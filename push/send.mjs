// Scheduled job (GitHub Actions): sends phone notifications for every family board
// that has devices signed up. Needs the FIREBASE_SERVICE_ACCOUNT repository secret.
// The timer starts it every 5 minutes. When something is due before the next start, it waits and sends that at its exact
// minute; otherwise it ends at once. Each round reads the boards again, so an event changed or deleted meanwhile is followed,
// and starts where the last round ended, so nothing is sent twice (the workflow never runs two of these at the same time).
// Prints only counts, because this repository's job logs are public.
import admin from 'firebase-admin';
import { plan, attention, nextDue, zoneOf } from './plan.mjs';
import { cleanProof } from './proof.mjs';

const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
if (!raw) { console.log('No FIREBASE_SERVICE_ACCOUNT secret yet: nothing to send.'); process.exit(0); }

// The error itself could quote part of the key, so it is never printed.
let cred; try { cred = admin.credential.cert(JSON.parse(raw)); } catch { console.log('FIREBASE_SERVICE_ACCOUNT is not a complete service account key file. Paste the whole file again.'); process.exit(1); }
admin.initializeApp({ credential: cred });
const db = admin.firestore(), fcm = admin.messaging();
const metaRef = db.collection('meta').doc('push'), AHEAD = 6.5 * 60e3; // 5 minutes to the next start, plus the time it takes to get going
const total = { sent: 0, failed: 0, removed: 0 };

// Sends everything that came due after `from`, up to now. Returns the next due minute before `until`, or 0.
async function round(from, now, until, test) {
  const subs = await db.collectionGroup('push').get();
  const byFam = new Map(); let next = 0;
  subs.forEach(d => {
    const fam = d.ref.parent.parent; if (!fam) return;
    const x = d.data(); (byFam.get(fam.id) || byFam.set(fam.id, { ref: fam, toks: [] }).get(fam.id)).toks.push({ id: d.id, ref: d.ref, member: x.member || '', lang: x.lang || 'en', tz: x.tz || 'Asia/Dubai' });
  });
  total.families = byFam.size; total.phones = 0;
  for (const { ref, toks } of byFam.values()) {
    const snap = await ref.get(); if (!snap.exists) continue;
    let S; try { S = JSON.parse(snap.data().state); } catch { continue; }
    if (!S || S.sample) continue;
    total.phones += toks.length;
    const tz = zoneOf(toks), seenRef = db.collection('meta').doc('seen-' + ref.id), seen = (await seenRef.get()).data() || null;
    const todo = attention(S, toks, seen, now, tz);
    const tests = !test ? [] : toks.map(x => ({ token: x.id, id: 'test', lang: x.lang === 'ar' ? 'ar' : 'en', title: x.lang === 'ar' ? '🔔 إشعار تجريبي' : '🔔 Test notification', body: x.lang === 'ar' ? 'الإشعارات تعمل على هذا الجهاز.' : 'Notifications work on this device.' }));
    const list = [...tests, ...plan(S, toks, from, now, tz), ...todo.out];
    for (let i = 0; i < list.length; i += 400) await send(list.slice(i, i + 400), toks);
    if (todo.seen) await seenRef.set(todo.seen);
    const at = nextDue(S, toks, now, until, tz); if (at && (!next || at < next)) next = at;
  }
  await metaRef.set({ last: now }, { merge: true });
  return next;
}

async function send(chunk, toks) {
  const res = await fcm.sendEach(chunk.map(n => ({
    token: n.token,
    // Data only: sw.js shows it, also while the board is open
    data: { title: n.title.slice(0, 120), body: n.body.slice(0, 600), tag: n.id, lang: n.lang },
    webpush: { headers: { Urgency: 'high', TTL: '14400' } },
  })));
  for (let j = 0; j < res.responses.length; j++) {
    const r = res.responses[j]; if (r.success) { total.sent++; continue; }
    total.failed++;
    const code = r.error && r.error.code;
    if (code === 'messaging/registration-token-not-registered' || code === 'messaging/invalid-registration-token') {
      const t = toks.find(x => x.id === chunk[j].token); if (t) { await t.ref.delete().catch(() => {}); total.removed++; }
    }
  }
}

const start = Date.now(), meta = (await metaRef.get()).data() || {}, last = meta.last;
// From the last run on (it can start late), at most 3 hours back
let now = start, next = await round(last ? Math.max(last, now - 3 * 3600e3) : now - 20 * 60e3, now, start + AHEAD, process.env.SEND_TEST === 'true');
while (next) {
  // Look again every minute while waiting, for changes to the board
  const wake = Math.min(next, (Math.floor(Date.now() / 60e3) + 1) * 60e3) + 500;
  await new Promise(r => setTimeout(r, Math.max(0, wake - Date.now())));
  const from = now; now = Date.now(); next = await round(from, now, start + AHEAD);
}
// About once an hour; a problem here must not stop the reminders
let photos = 0;
if (!(start - meta.clean < 55 * 60e3)) try { photos = await cleanProof(db, Date.now()); await metaRef.set({ clean: start }, { merge: true }); } catch { console.log('Old photos could not be checked this time.'); }
console.log(`Families: ${total.families}. Phones: ${total.phones}. Sent: ${total.sent}. Failed: ${total.failed}. Old devices removed: ${total.removed}. Old photos deleted: ${photos}. Ran for ${Math.round((Date.now() - start) / 1000)} seconds.`);
