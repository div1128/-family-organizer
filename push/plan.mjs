// Works out which phone notifications are due for one family board.
// Pure function: no network. Used by send.mjs and test.mjs.

import { prayers } from './pray.mjs';

const TX = {
  en: { rem: 'Reminder', tasks: 'Unfinished tasks', left: n => n === 1 ? '1 task left' : `${n} tasks left`, appts: 'Appointments', today: 'Today', tomorrow: 'Tomorrow', task: 'Task',
    gro: n => n === 1 ? '1 grocery item needs approval' : `${n} grocery items need approval`, rew: n => `${n} claimed a reward`,
    pray: n => `Time for ${n} prayer`, fajr: 'Fajr', dhuhr: 'Dhuhr', asr: 'Asr', maghrib: 'Maghrib', isha: 'Isha',
    sumT: (n, y) => `${y ? 'Yesterday' : 'Today'}'s work: ` + (n ? `${n} missed` : 'nothing missed'), sumN: (d, n) => `${d} of ${n} done`, sumMiss: 'Missed', sumOpen: 'Still open', sumDone: 'Finished', steps: (d, n) => `${d} of ${n} steps`, more: n => `${n} more` },
  ar: { rem: 'تذكير', tasks: 'مهام غير منجزة', left: n => n === 1 ? 'مهمة واحدة متبقية' : `${n} مهام متبقية`, appts: 'المواعيد', today: 'اليوم', tomorrow: 'غداً', task: 'مهمة',
    gro: n => n === 1 ? 'صنف واحد بانتظار الموافقة' : `أصناف بانتظار الموافقة: ${n}`, rew: n => `مكافأة جديدة: ${n}`,
    pray: n => `حان وقت صلاة ${n}`, fajr: 'الفجر', dhuhr: 'الظهر', asr: 'العصر', maghrib: 'المغرب', isha: 'العشاء',
    sumT: (n, y) => `${y ? 'مهام الأمس' : 'مهام اليوم'}: ` + (n ? `لم يُنجز ${n}` : 'لم يفت شيء'), sumN: (d, n) => `أُنجز ${d} من ${n}`, sumMiss: 'لم يُنجز', sumOpen: 'ما زال مفتوحاً', sumDone: 'أُنجز', steps: (d, n) => `${d} من ${n} خطوات`, more: n => `${n} أخرى` },
};

function parts(ms, tz) {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const o = {}; for (const p of f.formatToParts(ms)) o[p.type] = p.value; return o;
}
const offset = (ms, tz) => { const p = parts(ms, tz); return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - Math.floor(ms / 60000) * 60000; };
export const zoned = (date, time, tz) => {
  const [y, m, d] = date.split('-').map(Number), [h, mi] = (time || '09:00').split(':').map(Number);
  const g = Date.UTC(y, m - 1, d, h, mi); return g - offset(g - offset(g, tz), tz);
};
export const dkey = (ms, tz) => { const p = parts(ms, tz); return `${p.year}-${p.month}-${p.day}`; };
const addDays = (k, n) => { const d = new Date(k + 'T00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const dow = k => new Date(k + 'T00:00Z').getUTCDay();
// Does a task fall on day k? Same rule as dueOn in index.html: weekdays, only some weeks of the month (h.wk; week 1 starts
// on the first Monday), not before h.from, every second week from h.from with h.alt, or a "when needed" job from the day it was switched on (h.on), gone the day after it is ticked with h.once.
// off: the board's S.noSchool, {'YYYY-MM-DD': 1}. On those weekdays a task with h.sch 'on' is left out and one with 'off' is added.
// work: the board's S.offWork, {'person id|YYYY-MM-DD': 1}. A task with h.job is left out when that person is off, or off the day after with h.eve.
const monday = k => addDays(k, -((dow(k) + 6) % 7));
const altOn = (h, k) => !h.alt || !h.from || Math.round((Date.parse(monday(k)) - Date.parse(monday(h.from))) / 6048e5) % 2 === 0;
export function dueOn(h, k, off, work) {
  if (h.job && work && work[h.job + '|' + (h.eve ? addDays(k, 1) : k)]) return false;
  if (h.sch && off && off[k] && dow(k) > 0 && dow(k) < 6) { if (h.sch === 'on') return false; if (!(h.from && k < h.from)) return true; }
  if ('on' in h) return !!h.on && k >= h.on && !(h.once && Object.keys(h.done || {}).some(x => x >= h.on && x < k));
  return !(h.from && k < h.from) && (h.days || []).includes(dow(k)) && (!(h.wk || []).length || h.wk.includes(Math.ceil(+addDays(k, -((dow(k) + 6) % 7)).slice(8) / 7))) && altOn(h, k);
}
const okDate = k => /^\d{4}-\d\d-\d\d$/.test(k || '');
const okTime = t => /^\d\d:\d\d$/.test(t || '');

export function occurs(e, k) {
  if (!okDate(e.date) || k < e.date || (e.skip || []).includes(k)) return false;
  if (e.date === k) return true;
  if (!e.rep || (e.until && k > e.until)) return false;
  const a = new Date(e.date + 'T00:00Z'), b = new Date(k + 'T00:00Z');
  return e.rep === 'd' || (e.rep === 'w' && a.getUTCDay() === b.getUTCDay()) || (e.rep === 'm' && a.getUTCDate() === b.getUTCDate())
    || (e.rep === 'y' && a.getUTCDate() === b.getUTCDate() && a.getUTCMonth() === b.getUTCMonth());
}

// Who an event is for (same rule as evW in index.html). An empty list means everyone.
const evWho = (S, e) => (Array.isArray(e.members) && e.members.includes(e.member) ? e.members : [e.member]).filter(id => (S.members || []).some(m => m.id === id));

// The time zone most of the family's devices use, so one device with a wrong clock setting can't shift every reminder.
export const zoneOf = toks => { const n = {}; toks.forEach(x => { n[x.tz] = (n[x.tz] || 0) + 1; }); return Object.keys(n).sort((a, b) => n[b] - n[a] || (b === 'Asia/Dubai') - (a === 'Asia/Dubai'))[0]; };

// state: the family board; tokens: [{id, member, lang}]; window (from, now] in ms.
// Returns [{token, id, title, body, lang}].
export function plan(S, tokens, from, now, tz = 'Asia/Dubai') {
  const out = [], M = id => (S.members || []).find(m => m.id === id);
  const today = dkey(now, tz), days = [addDays(today, -1), today];
  const inWin = at => Number.isFinite(at) && at > from && at <= now;
  const fmt = (time, lang) => {
    if (!okTime(time)) return '';
    const [h, m] = time.split(':').map(Number);
    return new Date(Date.UTC(2000, 0, 1, h, m)).toLocaleTimeString(lang === 'ar' ? 'ar-AE' : 'en-GB', { timeZone: 'UTC', hour: 'numeric', minute: '2-digit', hour12: true });
  };
  const names = e => evWho(S, e).map(id => M(id).name);
  // member: one id, or a list of ids; none means everyone
  const forTok = (tok, member) => { const w = [].concat(member || []); return !M(tok.member) || !w.length || w.includes(tok.member); };
  const send = (id, member, mk) => tokens.forEach(tok => { if (forTok(tok, member)) { const L = TX[tok.lang] ? tok.lang : 'en'; const { title, body } = mk(L); out.push({ token: tok.id, id, title, body, lang: L }); } });

  // Appointment reminders
  (S.events || []).forEach(e => {
    if (!(e.rem >= 0)) return;
    for (let i = -1; i <= 2; i++) {
      const k = addDays(today, i);
      if (!occurs(e, k)) continue;
      const at = zoned(k, e.time, tz) - e.rem * 60000;
      if (inWin(at)) send(`e:${e.id}:${k}`, evWho(S, e), L => ({ title: '📅 ' + e.title, body: [[k === today ? TX[L].today : k === addDays(today, 1) ? TX[L].tomorrow : new Date(k + 'T00:00Z').toLocaleDateString(L === 'ar' ? 'ar-AE' : 'en-GB', { timeZone: 'UTC', weekday: 'long' }), fmt(e.time, L)].filter(Boolean).join(' '), names(e).join(L === 'ar' ? '، ' : ', ')].filter(Boolean).join(' · ') || TX[L].rem }));
    }
  });
  // Daily task reminders
  (S.habits || []).forEach(h => {
    if (!okTime(h.time)) return;
    days.forEach(k => {
      if (!dueOn(h, k, S.noSchool, S.offWork) || (h.done || {})[k]) return;
      const at = zoned(k, h.time, tz);
      if (inWin(at)) send(`h:${h.id}:${k}`, h.member, L => ({ title: '✅ ' + h.title, body: M(h.member)?.name || TX[L].task }));
    });
  });
  // List item reminders
  (S.lists || []).forEach(l => (l.items || []).forEach(i => {
    if (i.done || !/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(i.remind || '')) return;
    const [d, t] = i.remind.split('T'), at = zoned(d, t, tz);
    if (inWin(at)) send(`i:${i.id}`, i.member, L => ({ title: '📝 ' + i.text, body: l.name + (M(i.member) ? ' · ' + M(i.member).name : '') }));
  }));
  // 12:00 / 18:00 check-ins: each device gets its own person's unfinished tasks and coming appointments
  const nudges = (S.nudges || (S.nudge ? [S.nudge] : [])).filter(okTime);
  nudges.forEach(nt => days.forEach(k => {
    const at = zoned(k, nt, tz); if (!inWin(at)) return;
    const tm = addDays(k, 1);
    tokens.forEach(tok => {
      const me = M(tok.member), L = TX[tok.lang] ? tok.lang : 'en', lines = []; let tot = 0;
      (S.members || []).filter(m => !me || m.id === me.id).forEach(m => {
        const left = (S.habits || []).filter(h => h.member === m.id && dueOn(h, k, S.noSchool, S.offWork) && !(h.done || {})[k]);
        if (left.length) { tot += left.length; lines.push((me ? '' : m.name + ': ') + left.map(h => h.title).join(', ')); }
      });
      const ap = (S.events || []).filter(e => !me || !evWho(S, e).length || evWho(S, e).includes(me.id))
        .flatMap(e => [occurs(e, k) && (!e.time || e.time >= nt) ? { e, d: k } : null, occurs(e, tm) ? { e, d: tm } : null]).filter(Boolean)
        .sort((a, b) => (a.d + (a.e.time || '')).localeCompare(b.d + (b.e.time || '')));
      if (ap.length) lines.push('📅 ' + ap.map(({ e, d }) => (d === tm ? TX[L].tomorrow + ' ' : '') + (e.time ? fmt(e.time, L) + ' ' : '') + e.title + (!me && names(e).length ? ' (' + names(e).join(', ') + ')' : '')).join(' · '));
      if (lines.length) out.push({ token: tok.id, id: `n:${k}:${nt}`, title: tot ? TX[L].tasks + ' · ' + TX[L].left(tot) : TX[L].appts, body: lines.join('\n'), lang: L });
    });
  }));
  // Prayer times, when the board's prayer reminders are on. A late one is of no use, so it is dropped after 20 minutes.
  const pr = Object.assign({ on: true, remind: true, city: 'dubai' }, S.prayer || {});
  if (pr.on && pr.remind) days.forEach(k => Object.entries(prayers(k, pr, offset(zoned(k, '12:00', tz), tz) / 3600e3) || {}).forEach(([name, [h, m]]) => {
    const at = zoned(k, `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`, tz);
    if (inWin(at) && now - at < 20 * 60e3) send(`p:${name}:${k}`, '', L => ({ title: '🕌 ' + TX[L].pray(TX[L][name]), body: '' }));
  }));
  return out;
}

// The next minute, up to `until`, at which plan() has something to send; 0 if there is none.
export function nextDue(S, tokens, now, until, tz) {
  for (let at = (Math.floor(now / 60e3) + 1) * 60e3; at <= until; at += 60e3) if (plan(S, tokens, now, at, tz).length) return at;
  return 0;
}

const isGro = l => /grocer|shopping|مشتريات|تسوق|بقالة/i.test(l.name || '');
// Same rule as isOk in index.html: approval holds for the name and amount that were approved.
const approved = i => !!i.ok && (!('qty' in i) || i.ok === JSON.stringify([String(i.text).trim().toLowerCase(), +i.qty || 0, (+i.qty && i.unit) || '']));

// What each helper finished and missed on day k, as {title, body}; null when no helper had anything to do.
// A one-time "when needed" job switched on that same day stays on the helper's page, so it is "still open", not missed.
// The body is kept under MAX letters (send.mjs cuts at 600): the finished jobs are named only when everything fits,
// and long lists of missed jobs end in "3 more", so that every helper is still in it.
const MAX = 590;
export function summary(S, k, lang, past) {
  const T = TX[lang] || TX.en, sep = ' · ', dot = '. ';
  const all = (S.members || []).filter(m => m.role === 'Helper').map(m => {
    const mine = (S.habits || []).filter(h => h.member === m.id), isDone = h => !!(h.done || {})[k];
    const left = mine.filter(h => !isDone(h) && dueOn(h, k, S.noSchool, S.offWork)), open = left.filter(h => h.once && h.on === k), miss = left.filter(h => !open.includes(h));
    return { name: m.name, done: mine.filter(isDone), open, miss };
  }).filter(x => x.done.length + x.open.length + x.miss.length).sort((a, b) => !!b.miss.length - !!a.miss.length);
  if (!all.length) return null;
  const label = h => {
    const st = h.steps || [], n = h.each ? st.filter((_, i) => (h.sd || {})[(h.once && h.on ? h.on : k) + '|' + i]).length : 0;
    return h.title + (n ? ` (${T.steps(n, st.length)})` : '');
  };
  const cut = (l, max) => l.length <= max ? l.map(label).join(sep) : [...l.slice(0, max).map(label), T.more(l.length - max)].join(sep);
  const body = (max, full) => all.map(x => [`${x.name}: ${T.sumN(x.done.length, x.done.length + x.open.length + x.miss.length)}`,
    x.miss.length && `${T.sumMiss}: ${cut(x.miss, max)}`, x.open.length && `${T.sumOpen}: ${cut(x.open, max)}`,
    full && x.done.length && `${T.sumDone}: ${x.done.map(h => h.title).join(sep)}`].filter(Boolean).join(dot)).join('\n');
  let max = Math.max(1, ...all.map(x => Math.max(x.miss.length, x.open.length))), text = body(max, true);
  if (text.length > MAX) for (text = body(max); text.length > MAX && max > 1;) text = body(--max);
  return { title: '📋 ' + T.sumT(all.reduce((n, x) => n + x.miss.length, 0), past), body: text };
}
const SUM_AT = '21:45'; // the helpers finish at 21:30; before the quiet hours start at 22:00

// Things that wait for a parent: groceries to approve and rewards the children claimed. They have no set time, so
// `seen` ({gro: [item ids], rew: [reward ids]}, or null the first time) holds what parents were already told about.
// Also the helpers' summary, once a day from SUM_AT, only to devices set to a parent. If no run got through before 22:00 it is
// sent the next morning; seen.sum is the last day that was summed up.
// The rest goes to parents' devices and to devices that aren't set to one person. Quiet from 22:00 to 07:00; it is sent after.
// Returns {out, seen}; seen is null when there is nothing to store.
export function attention(S, tokens, seen, now, tz = 'Asia/Dubai') {
  const M = id => (S.members || []).find(m => m.id === id), hour = +parts(now, tz).hour;
  const to = tokens.filter(tok => !M(tok.member) || M(tok.member).role === 'Parent');
  if (!to.length || hour < 7 || hour >= 22) return { out: [], seen: null };
  const old = seen || {}, out = [], today = dkey(now, tz), yesterday = addDays(today, -1);
  const add = (id, mk) => to.forEach(tok => { const L = TX[tok.lang] ? tok.lang : 'en'; out.push({ token: tok.id, id, lang: L, ...mk(TX[L]) }); });
  // Items a parent added themselves need no alert
  const wait = (S.lists || []).filter(isGro).flatMap(l => l.items || []).filter(i => !i.done && !approved(i) && M(i.by)?.role !== 'Parent');
  if (wait.some(i => !(old.gro || []).includes(i.id)))
    add('g', T => ({ title: '🛒 ' + T.gro(wait.length), body: wait.slice(0, 12).map(i => i.text).join(', ') + (wait.length > 12 ? '…' : '') }));
  const rew = (S.rewards || []).filter(r => r.claimed && r.claimed >= yesterday);
  if (seen) rew.filter(r => !(old.rew || []).includes(r.id)).forEach(r => add('r:' + r.id, T => ({ title: '⭐ ' + T.rew(M(r.member)?.name || ''), body: r.title })));
  const p = parts(now, tz), evening = `${p.hour}:${p.minute}` >= SUM_AT, day = evening ? today : yesterday;
  if (evening ? old.sum !== day : old.sum && old.sum < day) to.filter(tok => M(tok.member)).forEach(tok => {
    const L = TX[tok.lang] ? tok.lang : 'en', x = summary(S, day, L, !evening); if (x) out.push({ token: tok.id, id: 'sum:' + day, lang: L, ...x });
  });
  const next = { gro: wait.map(i => i.id), rew: rew.map(r => r.id), sum: day }, same = x => JSON.stringify([x.gro, x.rew, x.sum]);
  return { out, seen: seen && same(old) === same(next) ? null : next };
}
