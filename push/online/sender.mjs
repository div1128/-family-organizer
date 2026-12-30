// The online reminder sender: one tick a minute, run by worker.mjs on Cloudflare. It does the same as send.mjs, but talks to
// Firestore and Cloud Messaging directly, because firebase-admin doesn't run there. What is due is decided by plan.mjs in both.
// Never logs names, texts or codes, only counts.
import { plan, attention, zoneOf } from '../plan.mjs';

const MIN = 60e3, CALLS = 40; // Cloudflare's free plan allows 50 outgoing requests per run

// Firestore's typed JSON
export const dec = v => 'integerValue' in v ? +v.integerValue : 'arrayValue' in v ? (v.arrayValue.values || []).map(dec)
  : 'mapValue' in v ? decAll(v.mapValue.fields) : 'nullValue' in v ? null : Object.values(v)[0];
const decAll = f => Object.fromEntries(Object.entries(f || {}).map(([k, v]) => [k, dec(v)]));
export const enc = v => v == null ? { nullValue: null } : typeof v === 'boolean' ? { booleanValue: v } : typeof v === 'string' ? { stringValue: v }
  : typeof v === 'number' ? (Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v })
  : Array.isArray(v) ? { arrayValue: { values: v.map(enc) } } : { mapValue: { fields: encAll(v) } };
const encAll = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => [k, enc(v)]));

const b64 = x => btoa(typeof x === 'string' ? x : String.fromCharCode(...new Uint8Array(x))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

// store: {get(key), put(key, value), delete(key)}, kept between ticks. env: FIREBASE_SERVICE_ACCOUNT, and other addresses for tests.
export class Sender {
  constructor(env, store, http = (...a) => fetch(...a)) {
    this.key = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT); this.store = store; this.http = http;
    this.root = `projects/${this.key.project_id}/databases/(default)/documents`;
    this.db = (env.FIRESTORE_URL || 'https://firestore.googleapis.com') + '/v1/' + this.root;
    this.fcm = `${env.FCM_URL || 'https://fcm.googleapis.com'}/v1/projects/${this.key.project_id}/messages:send`;
    this.token = null;
  }

  async signIn(now) {
    if (this.token && this.token.until > now) return this.token.value;
    const iat = Math.floor(now / 1000), part = o => b64(JSON.stringify(o));
    const text = part({ alg: 'RS256', typ: 'JWT' }) + '.' + part({ iss: this.key.client_email, aud: this.key.token_uri, iat, exp: iat + 3600,
      scope: 'https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/firebase.messaging' });
    const der = Uint8Array.from(atob(this.key.private_key.replace(/-----[^-]+-----|\s/g, '')), c => c.charCodeAt(0));
    const k = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
    const sig = b64(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', k, new TextEncoder().encode(text)));
    this.calls++;
    const r = await this.http(this.key.token_uri, { method: 'POST', body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${text}.${sig}` }), signal: AbortSignal.timeout(15e3) });
    if (!r.ok) throw new Error('sign-in ' + r.status);
    const j = await r.json(); this.token = { value: j.access_token, until: now + (j.expires_in - 300) * 1000 };
    return this.token.value;
  }

  async call(url, body, method = 'POST') {
    const auth = await this.signIn(Date.now()); this.calls++;
    return this.http(url, { method, headers: { Authorization: 'Bearer ' + auth, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(15e3) });
  }

  // Reads documents by path: Map of path -> {x, updateTime}, or {x: null} if missing
  async read(paths, fields) {
    const out = new Map(); if (!paths.length) return out;
    const r = await this.call(this.db + ':batchGet', { documents: paths.map(p => `${this.root}/${p}`), ...(fields && { mask: { fieldPaths: fields } }) });
    if (!r.ok) throw new Error('read ' + r.status);
    for (const d of await r.json()) {
      if (d.found) out.set(d.found.name.slice(this.root.length + 1), { x: decAll(d.found.fields), updateTime: d.found.updateTime });
      else if (d.missing) out.set(d.missing.slice(this.root.length + 1), { x: null });
    }
    return out;
  }

  // The signed-up phones: {family code: [{id, member, lang, tz}]}
  async phones(now) {
    const r = await this.call(this.db + ':runQuery', { structuredQuery: { from: [{ collectionId: 'push', allDescendants: true }] } });
    if (!r.ok) throw new Error('phones ' + r.status);
    const fams = {};
    for (const { document: d } of await r.json()) {
      const m = d && d.name.slice(this.root.length + 1).match(/^families\/([^/]+)\/push\/([^/]+)$/); if (!m) continue;
      const x = decAll(d.fields); (fams[m[1]] ||= []).push({ id: m[2], member: x.member || '', lang: x.lang || 'en', tz: x.tz || 'Asia/Dubai' });
    }
    await this.store.put('phones', { at: now, fams });
    return fams;
  }

  // The board, from the copy kept here unless its change number moved. Pictures aren't needed, so they aren't kept.
  async board(fid, rev) {
    const had = await this.store.get('board:' + fid); if (had && had.rev === rev) return JSON.parse(had.state);
    const x = (await this.read(['families/' + fid])).get('families/' + fid)?.x; if (!x) return null;
    let S = null; try { S = JSON.parse(x.state, (k, v) => typeof v === 'string' && v.startsWith('data:') ? '' : v); } catch {}
    await this.store.put('board:' + fid, { rev: x.rev, state: JSON.stringify(S) });
    return S;
  }

  // One look at every board. Returns true when there is more to send right away.
  async tick(clock = Date.now) {
    this.calls = 0;
    const left = await this.deliver(await this.store.get('outbox') || [], clock);
    if (left.more) return true;
    for (let i = 0; i < 3; i++) {
      const due = await this.look(clock(), !left.waiting); if (!due) continue; // send.mjs was first: look again from where it ended
      const rest = await this.deliver(due, clock, left.list);
      return rest.more;
    }
    return false;
  }

  // Works out what is due since the last look by any sender, and claims that time in one step, so nothing is sent twice.
  async look(now, healthy) {
    let kept = await this.store.get('phones'), fams = kept && now - kept.at < 5 * MIN ? kept.fams : await this.phones(now), fresh = !kept || fams !== kept.fams;
    const seenOf = f => 'meta/seen-' + f, codes = Object.keys(fams);
    const meta = await this.read(['meta/push', ...codes.map(seenOf)]), revs = await this.read(codes.map(f => 'families/' + f), ['rev', 'next']);
    const mp = meta.get('meta/push') || { x: null }, last = mp.x?.last, from = last ? Math.max(last, now - 180 * MIN) : now - 20 * MIN;
    if (from >= now) return [];
    if (!fresh && codes.some(f => revs.get('families/' + f)?.x?.next)) { await this.store.delete('phones'); return this.look(now, healthy); } // a family code was changed
    const out = [], writes = [];
    for (const f of codes) {
      const r = revs.get('families/' + f)?.x; if (!r || r.next) { await this.store.delete('board:' + f); continue; }
      const S = await this.board(f, r.rev); if (!S || S.sample) continue;
      const seen = meta.get(seenOf(f))?.x || null;
      const work = toks => { const tz = zoneOf(toks), a = attention(S, toks, seen, now, tz); return { list: [...plan(S, toks, from, now, tz), ...a.out], seen: a.seen }; };
      // The list of phones can be 5 minutes old. If anyone at all would get something, read it again first.
      let w = work(fams[f]);
      if (!fresh && (w.list.length || work([...fams[f], { id: '*', member: '', lang: 'en', tz: zoneOf(fams[f]) }]).list.length)) { fams = await this.phones(now); fresh = true; }
      if (!fams[f]) continue;
      w = work(fams[f]);
      out.push(...w.list.map(n => ({ ...n, fam: f, at: now, tries: 0 })));
      if (w.seen) writes.push({ update: { name: `${this.root}/${seenOf(f)}`, fields: encAll(w.seen) } });
    }
    // `online` tells send.mjs that it can stand back. It isn't renewed while messages can't be delivered.
    const stats = await this.store.get('stats') || { sent: 0, failed: 0 }, mine = { last: now, ...(healthy && { online: { at: now, ...stats } }) };
    writes.unshift({ update: { name: `${this.root}/meta/push`, fields: encAll(mine) }, updateMask: { fieldPaths: Object.keys(mine) }, currentDocument: mp.x ? { updateTime: mp.updateTime } : { exists: false } });
    const r = await this.call(this.db + ':commit', { writes });
    if (r.ok) return out;
    const status = (await r.json().catch(() => null))?.error?.status;
    if (['FAILED_PRECONDITION', 'ABORTED', 'ALREADY_EXISTS'].includes(status)) return null;
    throw new Error('claim ' + r.status);
  }

  // Sends as much as fits in this run. The rest, and what Google couldn't take just now, is kept for the next one.
  async deliver(list, clock, held = []) {
    if (!list.length) return { list: [], waiting: false, more: false };
    await this.store.put('outbox', [...list, ...held]);
    const keep = [], stats = await this.store.get('stats') || { sent: 0, failed: 0 }; let waiting = false;
    while (list.length && this.calls < CALLS) {
      const part = list.splice(0, Math.min(6, CALLS - this.calls));
      await Promise.all(part.map(async n => {
        let status = 0, body = null;
        try {
          const r = await this.call(this.fcm, { message: { token: n.token,
            data: { title: n.title.slice(0, 120), body: n.body.slice(0, 600), tag: n.id, lang: n.lang }, webpush: { headers: { Urgency: 'high', TTL: '14400' } } } });
          status = r.status; if (r.ok) { stats.sent++; return; }
          body = await r.json().catch(() => null);
        } catch {}
        const why = (body?.error?.details || []).map(d => d.errorCode);
        if (why.includes('UNREGISTERED')) {
          stats.failed++; await this.call(`${this.db}/families/${n.fam}/push/${encodeURIComponent(n.token)}`, null, 'DELETE').catch(() => {}); return;
        }
        // No answer, a busy service or a sign-in problem: try again each minute for up to 20 minutes
        if (!why.includes('SENDER_ID_MISMATCH') && (!status || status === 401 || status === 403 || status === 429 || status >= 500) && ++n.tries < 20 && clock() - n.at < 20 * MIN) { waiting = true; if (status === 401) this.token = null; keep.push(n); } else stats.failed++;
      }));
    }
    const rest = [...list, ...keep, ...held];
    await this.store.put('stats', stats);
    if (rest.length) await this.store.put('outbox', rest); else await this.store.delete('outbox');
    return { list: rest, waiting, more: list.length > 0 };
  }
}
