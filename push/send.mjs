// Scheduled job (GitHub Actions): sends phone notifications for every family board
// that has devices signed up. Needs the FIREBASE_SERVICE_ACCOUNT repository secret.
// Prints only counts, because this repository's job logs are public.
import admin from 'firebase-admin';
import { plan, attention, zoneOf } from './plan.mjs';

const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
if (!raw) { console.log('No FIREBASE_SERVICE_ACCOUNT secret yet: nothing to send.'); process.exit(0); }

// The error itself could quote part of the key, so it is never printed.
let cred; try { cred = admin.credential.cert(JSON.parse(raw)); } catch { console.log('FIREBASE_SERVICE_ACCOUNT is not a complete service account key file. Paste the whole file again.'); process.exit(1); }
admin.initializeApp({ credential: cred });
const db = admin.firestore(), fcm = admin.messaging();
const now = Date.now(), metaRef = db.collection('meta').doc('push');
const meta = (await metaRef.get()).data() || {};
// Window since the last run (GitHub can start runs late), at most 3 hours back.
const from = meta.last ? Math.max(meta.last, now - 3 * 3600e3) : now - 20 * 60e3;

const subs = await db.collectionGroup('push').get();
const byFam = new Map();
subs.forEach(d => {
  const fam = d.ref.parent.parent; if (!fam) return;
  const x = d.data(); (byFam.get(fam.id) || byFam.set(fam.id, { ref: fam, toks: [] }).get(fam.id)).toks.push({ id: d.id, ref: d.ref, member: x.member || '', lang: x.lang || 'en', tz: x.tz || 'Asia/Dubai' });
});

let phones = 0, sent = 0, failed = 0, removed = 0;
for (const { ref, toks } of byFam.values()) {
  const snap = await ref.get(); if (!snap.exists) continue;
  let S; try { S = JSON.parse(snap.data().state); } catch { continue; }
  if (!S || S.sample) continue;
  phones += toks.length;
  const seenRef = db.collection('meta').doc('seen-' + ref.id), seen = (await seenRef.get()).data() || null;
  const todo = attention(S, toks, seen, now, zoneOf(toks));
  const test = process.env.SEND_TEST !== 'true' ? [] : toks.map(x => ({ token: x.id, id: 'test', lang: x.lang === 'ar' ? 'ar' : 'en', title: x.lang === 'ar' ? '🔔 إشعار تجريبي' : '🔔 Test notification', body: x.lang === 'ar' ? 'الإشعارات تعمل على هذا الجهاز.' : 'Notifications work on this device.' }));
  const list = [...test, ...plan(S, toks, from, now, zoneOf(toks)), ...todo.out];
  for (let i = 0; i < list.length; i += 400) {
    const chunk = list.slice(i, i + 400);
    const res = await fcm.sendEach(chunk.map(n => ({
      token: n.token,
      // Data only: sw.js shows it, also while the board is open
      data: { title: n.title.slice(0, 120), body: n.body.slice(0, 600), tag: n.id, lang: n.lang },
      webpush: { headers: { Urgency: 'high', TTL: '14400' } },
    })));
    for (let j = 0; j < res.responses.length; j++) {
      const r = res.responses[j]; if (r.success) { sent++; continue; }
      failed++;
      const code = r.error && r.error.code;
      if (code === 'messaging/registration-token-not-registered' || code === 'messaging/invalid-registration-token') {
        const t = toks.find(x => x.id === chunk[j].token); if (t) { await t.ref.delete().catch(() => {}); removed++; }
      }
    }
  }
  if (todo.seen) await seenRef.set(todo.seen);
}
await metaRef.set({ last: now }, { merge: true });
console.log(`Families: ${byFam.size}. Phones: ${phones}. Sent: ${sent}. Failed: ${failed}. Old devices removed: ${removed}.`);
