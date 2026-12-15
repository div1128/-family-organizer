// Scheduled job (GitHub Actions): sends phone notifications for every family board
// that has devices signed up. Needs the FIREBASE_SERVICE_ACCOUNT repository secret.
// Prints only counts, because this repository's job logs are public.
import admin from 'firebase-admin';
import { plan } from './plan.mjs';

const SITE = process.env.SITE_URL || 'https://div1128.github.io/-family-organizer/';
const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
if (!raw) { console.log('No FIREBASE_SERVICE_ACCOUNT secret yet: nothing to send.'); process.exit(0); }

admin.initializeApp({ credential: admin.credential.cert(JSON.parse(raw)) });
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

let sent = 0, failed = 0, removed = 0;
for (const { ref, toks } of byFam.values()) {
  const snap = await ref.get(); if (!snap.exists) continue;
  let S; try { S = JSON.parse(snap.data().state); } catch { continue; }
  if (!S || S.sample) continue;
  const list = plan(S, toks, from, now, toks[0].tz);
  for (let i = 0; i < list.length; i += 400) {
    const chunk = list.slice(i, i + 400);
    const res = await fcm.sendEach(chunk.map(n => ({
      token: n.token,
      notification: { title: n.title.slice(0, 120), body: n.body.slice(0, 600) },
      webpush: { notification: { icon: SITE + 'icon-192.png', badge: SITE + 'icon-192.png', tag: n.id, renotify: true }, fcmOptions: { link: SITE } },
    })));
    for (let j = 0; j < res.responses.length; j++) {
      const r = res.responses[j]; if (r.success) { sent++; continue; }
      failed++;
      const code = r.error && r.error.code;
      if (code === 'messaging/registration-token-not-registered' || code === 'messaging/invalid-registration-token' || code === 'messaging/invalid-argument') {
        const t = toks.find(x => x.id === chunk[j].token); if (t) { await t.ref.delete().catch(() => {}); removed++; }
      }
    }
  }
}
await metaRef.set({ last: now }, { merge: true });
console.log(`Families with phones: ${byFam.size}. Sent: ${sent}. Failed: ${failed}. Old devices removed: ${removed}.`);
