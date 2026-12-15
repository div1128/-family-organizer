// Works out which phone notifications are due for one family board.
// Pure function: no network. Used by send.mjs (and the tests).

const TX = {
  en: { rem: 'Reminder', tasks: 'Unfinished tasks', left: n => n === 1 ? '1 task left' : `${n} tasks left`, appts: 'Appointments', tomorrow: 'Tomorrow', task: 'Task' },
  ar: { rem: 'تذكير', tasks: 'مهام غير منجزة', left: n => n === 1 ? 'مهمة واحدة متبقية' : `${n} مهام متبقية`, appts: 'المواعيد', tomorrow: 'غداً', task: 'مهمة' },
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

// state: the family board; tokens: [{id, member, lang}]; window (from, now] in ms.
// Returns [{token, id, title, body}].
export function plan(S, tokens, from, now, tz = 'Asia/Dubai') {
  const out = [], M = id => (S.members || []).find(m => m.id === id);
  const today = dkey(now, tz), days = [addDays(today, -1), today];
  const inWin = at => Number.isFinite(at) && at > from && at <= now;
  const fmt = (time, lang) => {
    if (!okTime(time)) return '';
    const [h, m] = time.split(':').map(Number);
    return new Date(Date.UTC(2000, 0, 1, h, m)).toLocaleTimeString(lang === 'ar' ? 'ar-AE' : 'en-GB', { timeZone: 'UTC', hour: 'numeric', minute: '2-digit' });
  };
  const forTok = (tok, member) => !tok.member || !member || tok.member === member || !M(tok.member);
  const send = (id, member, mk) => tokens.forEach(tok => { if (forTok(tok, member)) { const L = TX[tok.lang] ? tok.lang : 'en'; const { title, body } = mk(L); out.push({ token: tok.id, id, title, body }); } });

  // Appointment reminders
  (S.events || []).forEach(e => {
    if (!(e.rem >= 0)) return;
    for (let i = -1; i <= 2; i++) {
      const k = addDays(today, i);
      if (!occurs(e, k)) continue;
      const at = zoned(k, e.time, tz) - e.rem * 60000;
      if (inWin(at)) send(`e:${e.id}:${k}`, e.member, L => ({ title: '📅 ' + e.title, body: [fmt(e.time, L), M(e.member)?.name].filter(Boolean).join(' · ') || TX[L].rem }));
    }
  });
  // Daily task reminders
  (S.habits || []).forEach(h => {
    if (!okTime(h.time)) return;
    days.forEach(k => {
      if (!(h.days || []).includes(dow(k)) || (h.done || {})[k]) return;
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
        const left = (S.habits || []).filter(h => h.member === m.id && (h.days || []).includes(dow(k)) && !(h.done || {})[k]);
        if (left.length) { tot += left.length; lines.push((me ? '' : m.name + ': ') + left.map(h => h.title).join(', ')); }
      });
      const ap = (S.events || []).filter(e => !me || !e.member || e.member === me.id)
        .flatMap(e => [occurs(e, k) && (!e.time || e.time >= nt) ? { e, d: k } : null, occurs(e, tm) ? { e, d: tm } : null]).filter(Boolean)
        .sort((a, b) => (a.d + (a.e.time || '')).localeCompare(b.d + (b.e.time || '')));
      if (ap.length) lines.push('📅 ' + ap.map(({ e, d }) => (d === tm ? TX[L].tomorrow + ' ' : '') + (e.time ? fmt(e.time, L) + ' ' : '') + e.title + (!me && M(e.member) ? ' (' + M(e.member).name + ')' : '')).join(' · '));
      if (lines.length) out.push({ token: tok.id, id: `n:${k}:${nt}`, title: tot ? TX[L].tasks + ' · ' + TX[L].left(tot) : TX[L].appts, body: lines.join('\n') });
    });
  }));
  return out;
}
