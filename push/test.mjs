// Run with: node --test push/test.mjs   (no packages or network needed)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { plan, attention, summary, nextDue, zoned, zoneOf, dueOn } from './plan.mjs';
import { prayers } from './pray.mjs';

const TZ = 'Asia/Dubai', at = (d, t) => zoned(d, t, TZ);
const D = '2026-12-24'; // a Thursday
const board = x => ({ members: [{ id: 'p', name: 'Mum', role: 'Parent' }, { id: 'c', name: 'Omar', role: 'Child' }], prayer: { on: false }, ...x });
const toks = [{ id: 'T-mum', member: 'p', lang: 'en' }, { id: 'T-omar', member: 'c', lang: 'ar' }, { id: 'T-any', member: '', lang: 'en' }];
const run = (S, t, mins = 5) => plan(S, toks, at(D, t) - mins * 60e3, at(D, t), TZ);
const who = l => l.map(n => n.token).sort();

test('a timed task reaches its person and shared devices, once', () => {
  const S = board({ habits: [{ id: 'h', title: 'Read', member: 'c', days: [4], time: '17:00', done: {} }] });
  assert.deepEqual(who(run(S, '17:00')), ['T-any', 'T-omar']);
  assert.equal(run(S, '17:05').length, 0);
  assert.equal(run(S, '16:55').length, 0);
  S.habits[0].done[D] = true;
  assert.equal(run(S, '17:00').length, 0);
});

test('events are announced ahead of time, repeats included', () => {
  const S = board({ events: [{ id: 'e', title: 'Dentist', date: '2026-12-17', time: '16:00', member: 'c', rem: 60, rep: 'w' }] });
  const l = run(S, '15:02');
  assert.deepEqual(who(l), ['T-any', 'T-omar']);
  assert.match(l[0].title, /Dentist/);
  S.events[0].rem = -1;
  assert.equal(run(S, '15:02').length, 0);
});

test('the text says the day and the current time of the event', () => {
  const S = board({ events: [{ id: 'e', title: 'Dentist', date: '2026-12-25', time: '16:00', member: 'c', rem: 1440 }] });
  assert.match(run(S, '16:00').find(n => n.token === 'T-any').body, /^Tomorrow 4:00\spm/);
  Object.assign(S.events[0], { date: D, time: '22:15', rem: 0 }); // edited
  assert.equal(run(S, '16:00').length, 0);
  assert.match(run(S, '22:15').find(n => n.token === 'T-any').body, /^Today 10:15\spm/);
});

test('one device with a wrong time zone does not shift the reminders', () => {
  assert.equal(zoneOf([{ tz: 'UTC' }, { tz: TZ }]), TZ);
  assert.equal(zoneOf([{ tz: 'Europe/Paris' }, { tz: TZ }, { tz: 'Europe/Paris' }]), 'Europe/Paris');
});

test('an event for several people reaches each of them and nobody else', () => {
  const S = board({ nudges: ['12:00'], events: [{ id: 'e', title: 'Swimming', date: D, time: '16:00', member: 'c', members: ['c', 'd'], rem: 0 }] });
  S.members.push({ id: 'd', name: 'Sara', role: 'Child' });
  const all = [...toks, { id: 'T-sara', member: 'd', lang: 'en' }], go = t => plan(S, all, at(D, t) - 3e5, at(D, t), TZ);
  assert.deepEqual(who(go('16:00')), ['T-any', 'T-omar', 'T-sara']);
  assert.match(go('16:00').find(n => n.token === 'T-sara').body, /Omar, Sara/);
  assert.deepEqual(who(go('12:00')), ['T-any', 'T-omar', 'T-sara']);
  S.events[0].member = 'p'; // changed by a device with an older copy of the app
  assert.deepEqual(who(go('16:00')), ['T-any', 'T-mum']);
  Object.assign(S.events[0], { member: '', members: [] });
  assert.equal(go('16:00').length, 4);
});

test('the job knows the next minute with something to send', () => {
  const S = board({ events: [{ id: 'e', title: 'Dentist', date: D, time: '16:03', member: 'c', rem: 0 }] }), now = at(D, '16:00') + 20e3;
  assert.equal(nextDue(S, toks, now, now + 6.5 * 60e3, TZ), at(D, '16:03'));
  assert.equal(nextDue(S, toks, now, now + 2 * 60e3, TZ), 0);
  assert.equal(nextDue(S, toks, at(D, '16:03') + 5e2, at(D, '16:10'), TZ), 0);
});

test('list reminders and check-ins', () => {
  assert.equal(run(board({ lists: [{ name: 'Reminders', items: [{ id: 'i', text: 'Call', member: '', remind: D + 'T10:00' }] }] }), '10:03').length, 3);
  const S = board({ nudges: ['18:00'], habits: [{ id: 'h', title: 'Read', member: 'c', days: [4], time: '', done: {} }] });
  assert.deepEqual(who(run(S, '18:01')), ['T-any', 'T-omar']);
});

test('prayer reminders follow the setting and are dropped when late', () => {
  const [h, m] = prayers(D, { city: 'dubai' }, 4).maghrib, t = `${h}:${String(m).padStart(2, '0')}`;
  const S = board({ prayer: { on: true, remind: true, city: 'dubai' } });
  assert.equal(run(S, t).length, 3);
  assert.equal(plan(S, toks, at(D, t) - 1, at(D, t) + 30 * 60e3, TZ).length, 0);
  assert.equal(run(board({ prayer: { on: true, remind: false } }), t).length, 0);
});

test('prayer times agree with the ones in the app', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const cities = html.match(/const PRAY_CITIES=\{.*?\};/s)[0], calc = html.match(/function prayCalc[\s\S]*?return out\}/)[0];
  const [app, C] = new Function(cities + calc + 'return [prayCalc, PRAY_CITIES]')();
  for (const city in C) for (let i = 0; i < 366; i += 5) {
    const d = new Date(2026, 0, 1 + i), k = `2026-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    if (d.getFullYear() !== 2026) break;
    const a = app(d, ...C[city], 4), b = prayers(k, { city }, 4);
    for (const p in b) assert.deepEqual(b[p], [a[p].getHours(), a[p].getMinutes()], `${city} ${k} ${p}`);
  }
});

const gro = (...items) => board({ lists: [{ name: 'Groceries', items }] });
const item = (id, x) => ({ id, text: 'Milk', qty: 0, unit: '', done: false, by: 'c', ...x });

test('new groceries alert parents once', () => {
  const S = gro(item('1')), a = attention(S, toks, null, at(D, '15:00'), TZ);
  assert.deepEqual(who(a.out), ['T-any', 'T-mum']);
  assert.equal(attention(S, toks, a.seen, at(D, '15:05'), TZ).out.length, 0);
  S.lists[0].items.push(item('2', { text: 'Bread' }));
  const b = attention(S, toks, a.seen, at(D, '15:10'), TZ);
  assert.match(b.out[0].title, /^🛒 2 /);
  assert.equal(b.out[0].body, 'Milk, Bread');
});

test('approved, ticked and parent-added groceries stay quiet; a changed one alerts again', () => {
  const ok = JSON.stringify(['milk', 2, 'l']);
  const S = gro(item('1', { qty: 2, unit: 'l', ok }), item('2', { done: true }), item('3', { by: 'p' }));
  const a = attention(S, toks, null, at(D, '15:00'), TZ);
  assert.equal(a.out.length, 0);
  S.lists[0].items[0].qty = 3;
  assert.equal(attention(S, toks, a.seen, at(D, '15:05'), TZ).out.length, 2);
});

test('groceries wait overnight and are sent in the morning', () => {
  const S = gro(item('1')), n = attention(S, toks, null, at(D, '23:00'), TZ);
  assert.deepEqual(n, { out: [], seen: null });
  assert.equal(attention(S, toks, null, at('2026-12-25', '07:00'), TZ).out.length, 2);
});

test('a claimed reward alerts parents, but old claims do not', () => {
  const S = board({ rewards: [{ id: 'r', member: 'c', title: 'Park', claimed: D }] });
  const a = attention(S, toks, null, at(D, '15:00'), TZ);
  assert.equal(a.out.length, 0);
  S.rewards.push({ id: 's', member: 'c', title: 'Cinema', claimed: D });
  const b = attention(S, toks, a.seen, at(D, '15:05'), TZ);
  assert.deepEqual(b.out.map(n => n.body), ['Cinema', 'Cinema']);
});

test('monthly and when-needed tasks are only due on their days', () => {
  const wk = (n, k) => dueOn({ days: [5], wk: [n] }, k);
  assert.ok(wk(1, '2027-01-08')); // the first Monday of January 2027 is the 4th
  assert.ok(wk(4, '2027-01-01') && !wk(1, '2027-01-01')); // still in the week of Monday 28 December
  assert.ok(!wk(1, '2027-01-15') && !wk(1, '2027-01-07'));
  const from = k => dueOn({ days: [0, 1, 2, 3, 4, 5, 6], from: '2027-01-04' }, k);
  assert.ok(!from('2027-01-03') && from('2027-01-04') && from('2027-01-05'));
  const alt = { days: [5], from: '2027-01-01', alt: true };
  assert.deepEqual(['2026-12-18', '2027-01-01', '2027-01-08', '2027-01-15', '2027-01-22', '2027-01-29', '2027-02-05', '2027-02-12', '2027-02-26'].map(k => dueOn(alt, k)), [false, true, false, true, false, true, false, true, true]);
  const once = { days: [], on: '2027-01-05', once: true, done: { '2027-01-06': true } };
  assert.deepEqual(['2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07'].map(k => dueOn(once, k)), [false, true, true, false]);
  assert.ok(!dueOn({ days: [], on: '' }, D) && dueOn({ days: [], on: '2027-01-05', done: { '2027-01-06': true } }, '2027-01-07'));
  const S = board({ nudges: ['12:00'], habits: [{ id: 'h', title: 'Deep clean', member: 'c', days: [4], wk: [1], done: {} }] });
  assert.equal(run(S, '12:00').length, 0); // 24 December is in week 3
  S.habits[0].wk = [3];
  assert.deepEqual(who(run(S, '12:00')), ['T-any', 'T-omar']);
});

const helpers = habits => { const S = board({ habits: habits.map((h, i) => ({ id: 'h' + i, member: 'x', days: [0, 1, 2, 3, 4, 5, 6], done: {}, ...h })) });
  S.members.push({ id: 'x', name: 'Ana', role: 'Helper' }, { id: 'y', name: 'Ben', role: 'Helper' }); return S; };
const E = '2026-12-25';

test('the evening summary reaches parents once, at 21:45', () => {
  const S = helpers([{ title: 'Kitchen', done: { [D]: true } }, { title: 'Ironing' }, { title: 'Wash car', member: 'y', done: { [D]: true } }]);
  const a = attention(S, toks, null, at(D, '21:40'), TZ);
  assert.equal(a.out.length, 0);
  const b = attention(S, toks, a.seen, at(D, '21:45'), TZ);
  assert.deepEqual(who(b.out), ['T-mum']);
  assert.equal(b.out[0].title, "📋 Today's work: 1 missed");
  assert.equal(b.out[0].body, 'Ana: 1 of 2 done. Missed: Ironing. Finished: Kitchen\nBen: 1 of 1 done. Finished: Wash car');
  assert.deepEqual(attention(S, toks, b.seen, at(D, '21:50'), TZ), { out: [], seen: null });
  assert.equal(attention(S, toks, b.seen, at(E, '07:00'), TZ).out.length, 0);
  assert.equal(attention(S, toks, b.seen, at(E, '21:46'), TZ).out.length, 1);
});

test('a summary that could not go out before 22:00 comes the next morning, about the day before', () => {
  const S = helpers([{ title: 'Kitchen', done: { [E]: true } }]), seen = { gro: [], rew: [], sum: '2026-12-23' };
  assert.equal(attention(S, toks, seen, at(D, '22:10'), TZ).out.length, 0);
  const m = attention(S, toks, seen, at(E, '07:00'), TZ);
  assert.equal(m.out[0].title, "📋 Yesterday's work: 1 missed");
  assert.equal(m.seen.sum, D);
  // the first run ever, or the first after this was added, does not report about yesterday
  assert.equal(attention(S, toks, { gro: [], rew: [] }, at(E, '09:00'), TZ).out.length, 0);
});

test('tasks that are not due are not missed', () => {
  assert.equal(summary(helpers([{ title: 'A', from: E }, { title: 'B', days: [], on: '' }, { title: 'C', days: [1] }, { title: 'D', member: 'c' }]), D, 'en'), null);
  assert.equal(attention(helpers([{ title: 'A', from: E }]), toks, null, at(D, '21:45'), TZ).out.length, 0);
  const job = { title: 'Breakfast', days: [], once: true, on: D }, S = helpers([job]);
  assert.equal(summary(S, D, 'en').body, 'Ana: 0 of 1 done. Still open: Breakfast');
  assert.match(summary(S, E, 'en').body, /Missed: Breakfast/);
  Object.assign(S.habits[0], { done: { [D]: true }, on: '' }); // ticked, then switched off
  assert.equal(summary(S, D, 'en').body, 'Ana: 1 of 1 done. Finished: Breakfast');
});

test('a half-done task says how many steps were ticked', () => {
  const S = helpers([{ title: 'Cars', each: true, steps: ['a', 'b', 'c'], sd: { [D + '|0']: 1, [D + '|2']: 1, ['2026-12-23|1']: 1 } }]);
  assert.match(summary(S, D, 'en').body, /Missed: Cars \(2 of 3 steps\)/);
  assert.match(summary(S, D, 'ar').body, /2 من 3/);
});

test('a long summary stays short enough and still has every helper', () => {
  const S = helpers(Array.from({ length: 40 }, (_, i) => ({ title: 'A task with quite a long name ' + i, member: i % 2 ? 'x' : 'y' })));
  for (const L of ['en', 'ar']) { const b = summary(S, D, L).body; assert.ok(b.length <= 590 && /Ana/.test(b) && /Ben/.test(b), b); }
  assert.match(summary(S, D, 'en').body, /\d+ more/);
});

test('tasks hidden on a day with no school are not missed', () => {
  const S = helpers([{ title: 'Lunch bags', sch: 'on' }, { title: 'Wash clothes', days: [], on: '', once: true, sch: 'off' }]);
  assert.match(summary(S, D, 'en').body, /Missed: Lunch bags$/);
  S.noSchool = { [D]: 1 };
  assert.match(summary(S, D, 'en').body, /Missed: Wash clothes$/);
});

test('days with no school hide school tasks and show the ones for days off', () => {
  const lunch = { id: 'l', title: 'Lunch bags', member: 'c', days: [1, 2, 4], time: '07:00', sch: 'on', done: {} };
  const wash = { id: 'w', title: 'Wash', member: 'c', days: [], on: '', once: true, sch: 'off', done: {} }, off = { [D]: 1, '2026-12-26': 1 };
  assert.ok(dueOn(lunch, D) && dueOn(lunch, D, {}) && !dueOn(lunch, D, off));
  assert.ok(!dueOn(wash, D, {}) && dueOn(wash, D, off) && !dueOn(wash, '2026-12-25', off));
  assert.ok(!dueOn(wash, '2026-12-26', off)); // a Saturday
  assert.ok(dueOn({ days: [4] }, D, off)); // other tasks stay
  const S = board({ nudges: ['12:00'], habits: [lunch, wash] });
  assert.equal(run(S, '07:00').length, 2);
  assert.match(run(S, '12:00')[0].body, /Lunch bags/);
  S.noSchool = off;
  assert.equal(run(S, '07:00').length, 0);
  assert.ok(run(S, '12:00').length === 2 && run(S, '12:00').every(n => /Wash/.test(n.body) && !/Lunch/.test(n.body)));
});

test('the app and the reminders agree on which days a task falls', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const rule = html.match(/const wkNo=[\s\S]*?(?=\nconst hj=)/)[0];
  const app = new Function('S', 'key', 'addD', rule + ';return dueOn');
  const key = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const addD = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const off = { '2027-01-04': 1, '2027-01-08': 1, '2027-01-09': 1 }, work = { 'p|2027-01-05': 1, 'p|2027-01-08': 1, 'q|2027-01-04': 1 }, due = app({ noSchool: off, offWork: work }, key, addD);
  const kinds = [{ days: [1, 2, 4] }, { days: [5], wk: [1] }, { days: [1, 5], from: '2027-01-06' }, { days: [0, 5], from: '2027-01-01', alt: true }, { days: [], on: '' }, { days: [], on: '2027-01-05', once: true, done: { '2027-01-06': true } }];
  for (const h of kinds) for (const sch of ['', 'on', 'off']) for (const j of [{}, { job: 'p' }, { job: 'p', eve: true }]) for (let i = 0; i < 40; i++) {
    const d = new Date(2026, 11, 25 + i), t = { ...h, sch, ...j };
    assert.equal(due(t, d), dueOn(t, key(d), off, work), `${JSON.stringify(t)} ${key(d)}`);
  }
});

test('a task for someone\'s work is skipped when they are off, also the evening before', () => {
  const work = { ['p|2026-12-25']: 1 }, eve = { id: 'b', title: 'Work breakfast', member: 'c', days: [3, 4], time: '20:00', job: 'p', eve: true, done: {} };
  assert.ok(!dueOn(eve, D, {}, work) && dueOn(eve, '2026-12-23', {}, work) && dueOn(eve, D, {}, {}));
  assert.ok(dueOn({ days: [4], job: 'p' }, D, {}, work) && !dueOn({ days: [5], job: 'p' }, '2026-12-25', {}, work));
  assert.ok(dueOn({ ...eve, job: 'c' }, D, {}, work));
  const S = board({ habits: [eve] });
  assert.equal(run(S, '20:00').length, 2);
  S.offWork = work;
  assert.equal(run(S, '20:00').length, 0);
});
