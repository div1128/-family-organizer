// Prayer times for one day: the same calculation as prayCalc in index.html (test.mjs checks that they agree).
const CITIES = {dubai:[25.2048,55.2708],abudhabi:[24.4539,54.3773],sharjah:[25.3463,55.4209],ajman:[25.4052,55.5136],uaq:[25.5647,55.5552],rak:[25.8007,55.9762],fujairah:[25.1288,56.3265],alain:[24.2075,55.7447]};
const R = Math.PI / 180, sin = d => Math.sin(d * R), cos = d => Math.cos(d * R), tan = d => Math.tan(d * R);
const asin = x => Math.asin(x) / R, acos = x => Math.acos(x) / R, atan2 = (y, x) => Math.atan2(y, x) / R, acot = x => Math.atan(1 / x) / R;
const fix = (a, b) => { a -= b * Math.floor(a / b); return a < 0 ? a + b : a; };

// date 'YYYY-MM-DD', conf {city, lat, lng}, tz in hours. Returns {fajr: [hour, minute], ...} in local time, or null.
export function prayers(date, conf, tz) {
  const [lat, lng] = conf.city === 'here' && Number.isFinite(conf.lat) ? [conf.lat, conf.lng] : CITIES[conf.city] || CITIES.dubai;
  let [y, m, d] = date.split('-').map(Number); if (m <= 2) { y--; m += 12; }
  const A = Math.floor(y / 100), B = 2 - A + Math.floor(A / 4);
  const jd = Math.floor(365.25 * (y + 4716)) + Math.floor(30.6001 * (m + 1)) + d + B - 1524.5 - lng / (15 * 24);
  const sun = t => {
    const D = jd + t - 2451545, g = fix(357.529 + 0.98560028 * D, 360), q = fix(280.459 + 0.98564736 * D, 360);
    const L = fix(q + 1.915 * sin(g) + 0.02 * sin(2 * g), 360), e = 23.439 - 0.00000036 * D, RA = atan2(cos(e) * sin(L), cos(L)) / 15;
    return { decl: asin(sin(e) * sin(L)), eqt: q / 15 - fix(RA, 24) };
  };
  const mid = t => fix(12 - sun(t).eqt, 24);
  const angle = (a, t, before) => { const dc = sun(t).decl, T = acos((-sin(a) - sin(dc) * sin(lat)) / (cos(dc) * cos(lat))) / 15; return mid(t) + (before ? -T : T); };
  const asr = t => angle(-acot(1 + tan(Math.abs(lat - sun(t).decl))), t);
  const h = { fajr: angle(18.2, 5 / 24, true), dhuhr: mid(12 / 24), asr: asr(13 / 24), maghrib: angle(0.833, 18 / 24), isha: angle(18.2, 18 / 24) };
  const extra = { dhuhr: 2, asr: 1, maghrib: 2 }, out = {};
  for (const k in h) {
    if (!Number.isFinite(h[k])) return null;
    const min = Math.round((h[k] + tz - lng / 15) * 60) + (extra[k] || 0);
    out[k] = [Math.floor(min / 60) % 24, min % 60];
  }
  return out;
}
