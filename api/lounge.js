// /api/lounge  (Global Coaching Lounge availability grid)
//
// GET              -> { weekStart, weekEnd, people: [{ id, name, tz, slots }] }
// POST {action:"save", id?, token, name, tz, slots}  -> { id }
// POST {action:"remove", id, token}                  -> { ok }
//
// Slots are whole half-hours since 1970 in UTC (ms / 1800000), so every
// coach's browser can show them in its own time zone.
// The week runs from Sunday 08:00 UK time and clears itself after that.
//
// Storage: Upstash Redis, added in Vercel -> Storage -> Upstash (free plan).
// Vercel sets KV_REST_API_URL + KV_REST_API_TOKEN (or UPSTASH_REDIS_REST_URL
// + UPSTASH_REDIS_REST_TOKEN) automatically when it is connected.

const crypto = require('crypto');

const HALF_HOUR = 30 * 60 * 1000;
const MAX_PEOPLE = 150;
const MAX_NAME = 40;

function send(res, status, obj) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex');
  res.end(JSON.stringify(obj));
}

function readBody(req) {
  if (req.body && typeof req.body === 'object') return Promise.resolve(req.body);
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', c => { data += c; if (data.length > 100000) reject(Object.assign(new Error('Too big'), { status: 413 })); });
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch (e) { reject(Object.assign(new Error('Bad JSON'), { status: 400 })); } });
    req.on('error', reject);
  });
}

async function redis(cmd) {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) throw Object.assign(new Error('The Lounge database is not connected yet.'), { status: 503 });
  const r = await fetch(url, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmd)
  });
  const j = await r.json();
  if (j.error) throw new Error(j.error);
  return j.result;
}

// UTC time of a wall-clock moment in a time zone
function zonedToUtc(y, m, d, h, mi, tz) {
  const guess = Date.UTC(y, m - 1, d, h, mi);
  const off = (t) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit'
    }).formatToParts(new Date(t)).map(x => [x.type, x.value]));
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - t;
  };
  let t = guess - off(guess);
  t = guess - off(t);
  return t;
}

// The week starts Sunday 08:00 UK time, so coaches can fill in the coming week on Sunday
const RESET_HOUR = 8;
function currentWeek(now = Date.now()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short'
  }).formatToParts(new Date(now)).map(x => [x.type, x.value]));
  const dow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday);
  let sun = new Date(Date.UTC(+p.year, +p.month - 1, +p.day - dow));
  const at = (d) => zonedToUtc(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), RESET_HOUR, 0, 'Europe/London');
  if (at(sun) > now) sun = new Date(sun.getTime() - 7 * 86400000);
  const nx = new Date(sun.getTime() + 7 * 86400000);
  return { start: at(sun), end: at(nx), key: 'lounge:' + sun.toISOString().slice(0, 10) };
}

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const cleanName = (s) => String(s || '').replace(/[<>\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);
// Only a UTC offset label is stored (e.g. "UTC+1"), never a city, for privacy
const validTz = (tz) => { const s = String(tz || '').trim(); return /^UTC([+-]\d{1,2}(:\d{2})?)?$/.test(s) ? s : 'UTC'; };

async function load(key) {
  const flat = (await redis(['HGETALL', key])) || [];
  const out = {};
  for (let i = 0; i < flat.length; i += 2) { try { out[flat[i]] = JSON.parse(flat[i + 1]); } catch (e) {} }
  return out;
}

module.exports = async (req, res) => {
  try {
    const wk = currentWeek();
    if (req.method === 'GET') {
      const all = await load(wk.key);
      const people = Object.entries(all)
        .map(([id, p]) => ({ id, name: p.name, tz: validTz(p.tz), slots: p.slots || [], at: p.at || 0 }))
        .sort((a, b) => a.at - b.at)
        .map(({ at, ...p }) => p);
      return send(res, 200, { weekStart: wk.start, weekEnd: wk.end, people });
    }
    if (req.method !== 'POST') return send(res, 405, { error: 'Use GET or POST.' });

    const b = await readBody(req);
    const token = String(b.token || '');
    if (token.length < 20 || token.length > 100) return send(res, 400, { error: 'Missing device key.' });

    if (b.action === 'remove') {
      const all = await load(wk.key);
      const p = all[b.id];
      if (!p) return send(res, 200, { ok: true });
      if (p.key !== sha(token)) return send(res, 403, { error: 'You can only remove your own times.' });
      await redis(['HDEL', wk.key, b.id]);
      return send(res, 200, { ok: true });
    }

    if (b.action === 'save') {
      const name = cleanName(b.name);
      if (!name) return send(res, 400, { error: 'Add your name first.' });
      const lo = Math.ceil(wk.start / HALF_HOUR), hi = Math.floor(wk.end / HALF_HOUR);
      const slots = [...new Set((Array.isArray(b.slots) ? b.slots : []).map(Number))]
        .filter(n => Number.isInteger(n) && n >= lo && n < hi).sort((a, c) => a - c);
      const all = await load(wk.key);
      let id = typeof b.id === 'string' && /^[a-z0-9]{8,24}$/.test(b.id) ? b.id : null;
      if (id && all[id]) {
        if (all[id].key !== sha(token)) return send(res, 403, { error: 'You can only change your own times.' });
      } else {
        if (Object.keys(all).length >= MAX_PEOPLE) return send(res, 429, { error: 'The Lounge is full this week.' });
        id = id || crypto.randomBytes(8).toString('hex');
      }
      const prev = all[id];
      await redis(['HSET', wk.key, id, JSON.stringify({ name, tz: validTz(b.tz), slots, key: sha(token), at: prev ? prev.at : Date.now() })]);
      await redis(['EXPIRE', wk.key, String(Math.ceil((wk.end - Date.now()) / 1000) + 7 * 86400)]);
      return send(res, 200, { id });
    }
    return send(res, 400, { error: 'Unknown action.' });
  } catch (e) {
    return send(res, e.status || 500, { error: e.status ? e.message : 'Something went wrong. Try again in a moment.' });
  }
};

module.exports.currentWeek = currentWeek;
