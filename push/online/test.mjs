// Run with: node --test push/online/test.mjs   (no packages or network needed)
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { Sender, enc, dec } from './sender.mjs';

const pem = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }).privateKey;
const env = { FIREBASE_SERVICE_ACCOUNT: JSON.stringify({ project_id: 'p', private_key: pem, client_email: 'x@p', token_uri: 'https://token' }) };
const ROOT = 'projects/p/databases/(default)/documents/', FAM = 'families/' + 'a'.repeat(20);
const at = t => Date.parse(`2026-12-24T${t}:00+04:00`), member = 'm';

// A small stand-in for Firestore and Cloud Messaging
function world(S, phones = ['one', 'two']) {
  const w = { docs: new Map(), sent: [], down: false, v: 0 };
  w.set = (p, x) => w.docs.set(p, { x, t: String(++w.v) });
  w.save = () => w.set(FAM, { state: JSON.stringify(S), rev: (w.docs.get(FAM)?.x.rev || 0) + 1 });
  w.save(); phones.forEach(id => w.set(`${FAM}/push/${id}`, { member, lang: 'en', tz: 'Asia/Dubai' }));
  const doc = p => ({ name: ROOT + p, fields: enc(w.docs.get(p).x).mapValue.fields, updateTime: w.docs.get(p).t });
  const reply = (x, status = 200) => new Response(JSON.stringify(x), { status });
  w.http = async (url, { method, body }) => {
    if (url === 'https://token') return reply({ access_token: 't', expires_in: 3600 });
    if (method === 'DELETE') { w.docs.delete(url.split('/documents/')[1]); return reply({}); }
    const b = JSON.parse(body);
    if (url.endsWith(':batchGet')) return reply(b.documents.map(n => n.slice(ROOT.length)).map(p => w.docs.has(p) ? { found: doc(p) } : { missing: ROOT + p }));
    if (url.endsWith(':runQuery')) return reply([...w.docs.keys()].filter(p => p.includes('/push/')).map(p => ({ document: doc(p) })));
    if (url.endsWith(':commit')) {
      for (const { update: { name }, currentDocument: c } of b.writes) {
        const d = w.docs.get(name.slice(ROOT.length)); if (c && (c.updateTime ? c.updateTime !== d?.t : !!d)) return reply({ error: { status: 'FAILED_PRECONDITION' } }, 400);
      }
      b.writes.forEach(({ update: u, updateMask }) => { const p = u.name.slice(ROOT.length), x = dec({ mapValue: u }); w.set(p, updateMask ? { ...w.docs.get(p)?.x, ...x } : x); });
      return reply({});
    }
    if (w.down) return reply({}, 503);
    if (b.message.token === 'gone') return reply({ error: { details: [{ errorCode: 'UNREGISTERED' }] } }, 404);
    w.sent.push(b.message.token + ' ' + b.message.data.title); return reply({});
  };
  w.sender = () => { const m = new Map(); return new Sender(env, { get: async k => structuredClone(m.get(k)), put: async (k, v) => void m.set(k, structuredClone(v)), delete: async k => void m.delete(k) }, w.http); };
  return w;
}
const board = (...times) => ({ members: [{ id: member, name: 'M', role: 'Parent' }], prayer: { on: false }, nudges: [], events: times.map(t => ({ id: t, date: '2026-12-24', time: t, title: t, member, rem: 0 })) });

test('sends at the minute, also what was added just before, and only once', async () => {
  const S = board('10:44'), w = world(S), s = w.sender(), tick = t => s.tick(() => at(t) + 300);
  await tick('10:43'); assert.deepEqual(w.sent, []);
  S.events.push(...board('10:44').events.map(e => ({ ...e, id: 'late', title: 'late' }))); w.save();
  await tick('10:44'); assert.deepEqual(w.sent.sort(), ['one 📅 10:44', 'one 📅 late', 'two 📅 10:44', 'two 📅 late']);
  await tick('10:45'); assert.equal(w.sent.length, 4);
  assert.equal(w.docs.get('meta/push').x.online.at, at('10:45') + 300);
});

test('two senders at the same moment never send the same thing', async () => {
  const w = world(board('10:44')); w.set('meta/push', { last: at('10:40') });
  await Promise.all([w.sender(), w.sender(), w.sender()].map(s => s.tick(() => at('10:44') + 300)));
  assert.equal(w.sent.length, 2);
});

test('keeps trying while Google is unreachable, and does not claim to be working', async () => {
  const w = world(board('10:44')), s = w.sender(); await s.tick(() => at('10:43')); w.down = true;
  await s.tick(() => at('10:44')); const seen = w.docs.get('meta/push').x.online.at;
  await s.tick(() => at('10:45')); assert.equal(w.docs.get('meta/push').x.online.at, seen);
  w.down = false; await s.tick(() => at('10:46')); await s.tick(() => at('10:47'));
  assert.equal(w.sent.length, 2);
});

test('a new phone gets a reminder although the list of phones is kept for 5 minutes, and a removed one is dropped', async () => {
  const w = world(board('10:44'), ['gone']), s = w.sender(); await s.tick(() => at('10:43'));
  w.set(`${FAM}/push/new`, { member, lang: 'en', tz: 'Asia/Dubai' });
  await s.tick(() => at('10:44')); assert.deepEqual(w.sent, ['new 📅 10:44']); assert.ok(!w.docs.has(`${FAM}/push/gone`));
});

test('many at once are spread over runs of fewer than 50 requests', async () => {
  const S = board('10:44'); S.events = Array.from({ length: 50 }, (_, i) => ({ ...S.events[0], id: 'e' + i }));
  const w = world(S), s = w.sender(); w.set('meta/push', { last: at('10:43') });
  let more; do { more = await s.tick(() => at('10:44')); assert.ok(s.calls < 50); } while (more);
  assert.equal(w.sent.length, 100);
});
