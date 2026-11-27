// Shared helpers for online contract signing.
// Files starting with "_" inside /api are not public endpoints on Vercel.
//
// Environment variables (set in Vercel → Project → Settings → Environment Variables):
//   CONTRACT_SECRET  long random text used to lock links so nobody can change the terms
//   ADMIN_KEY        your own password for creating signing links from the generator
//   RESEND_API_KEY   from resend.com → API Keys
//   MAIL_FROM        e.g. "coach kris. <contracts@coachkris.co.uk>" (domain verified in Resend)
//   OWNER_EMAIL      where your copy goes (default hello.coachkris@gmail.com)

const crypto = require('crypto');

const OWNER_EMAIL_DEFAULT = 'hello.coachkris@gmail.com';
const MAX_FIELD = 2000;

function b64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromB64url(str) {
  return Buffer.from(String(str).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
}

function secret() {
  const s = process.env.CONTRACT_SECRET;
  if (!s || s.length < 16) {
    const err = new Error('Signing is not set up yet: CONTRACT_SECRET is missing.');
    err.status = 503;
    throw err;
  }
  return s;
}

function hmac(data) {
  return b64url(crypto.createHmac('sha256', secret()).update(data).digest());
}

// token = base64url(json) + "." + signature
function seal(obj) {
  const body = b64url(JSON.stringify(obj));
  return body + '.' + hmac(body);
}

function open(token) {
  if (typeof token !== 'string' || token.length > 20000) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expected = hmac(body);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try { return JSON.parse(fromB64url(body).toString('utf8')); } catch (e) { return null; }
}

function clean(v, max) {
  return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max || MAX_FIELD);
}

function normaliseName(n) {
  return clean(n, 200).normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function initials(name) {
  return clean(name, 200).split(/\s+/).filter(Boolean).map(w => w[0].toUpperCase() + '.').join(' ');
}

function sha256(text) {
  return crypto.createHash('sha256').update(String(text), 'utf8').digest('hex');
}

function isEmail(e) {
  return /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(e);
}

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function siteOrigin(req) {
  const host = req.headers['x-forwarded-host'] || req.headers.host || 'www.coachkris.co.uk';
  const proto = req.headers['x-forwarded-proto'] || 'https';
  return proto + '://' + host;
}

function clientIp(req) {
  const xf = req.headers['x-forwarded-for'];
  if (xf) return String(xf).split(',')[0].trim();
  return req.headers['x-real-ip'] || (req.socket && req.socket.remoteAddress) || 'unknown';
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') { try { return JSON.parse(req.body); } catch (e) { return {}; } }
  return await new Promise(resolve => {
    let data = '';
    req.on('data', c => { data += c; if (data.length > 200000) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(data || '{}')); } catch (e) { resolve({}); } });
    req.on('error', () => resolve({}));
  });
}

function send(res, status, obj) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(obj));
}

async function sendEmail({ to, subject, html, text, replyTo }) {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.MAIL_FROM;
  if (!key || !from) {
    const err = new Error('Email is not set up yet: RESEND_API_KEY or MAIL_FROM is missing.');
    err.status = 503;
    throw err;
  }
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { 'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, to: [to], subject, html, text, reply_to: replyTo || undefined })
  });
  if (!r.ok) {
    const detail = await r.text().catch(() => '');
    const err = new Error('Email could not be sent (' + r.status + '). ' + detail.slice(0, 300));
    err.status = 502;
    throw err;
  }
  return r.json().catch(() => ({}));
}

module.exports = {
  OWNER_EMAIL_DEFAULT, b64url, seal, open, clean, normaliseName, initials, sha256, isEmail, esc,
  siteOrigin, clientIp, readBody, send, sendEmail
};
