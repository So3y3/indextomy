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


// Branded email layout shared by the invitation and the signed-copy emails.
// Built with tables and inline styles so it looks right in Gmail, Outlook and Apple Mail.
function emailShell({ preheader, eyebrow, title, intro, cards, button, after, footerNote, origin }) {
  const logo = (origin || 'https://www.coachkris.co.uk') + '/favicon-180.png';
  const cardRows = (cards || []).map(([k, v, dark]) => dark
    ? `<td style="background:#141414;border-radius:14px;padding:14px 16px;vertical-align:top"><div style="font-size:12px;font-weight:700;color:#FF6B00;margin-bottom:4px">${esc(k)}</div><div style="font-size:24px;font-weight:800;color:#FFFFFF;letter-spacing:-0.5px">${esc(v)}</div></td>`
    : `<td style="background:#FFFFFF;border-radius:14px;padding:14px 16px;vertical-align:top"><div style="font-size:12px;font-weight:700;color:#6E6A63;margin-bottom:4px">${esc(k)}</div><div style="font-size:15px;font-weight:700;color:#141414;line-height:1.35">${esc(v)}</div></td>`
  ).join('<td style="width:10px"></td>');
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"></head>
<body style="margin:0;padding:0;background:#F7F6F2;font-family:Helvetica,Arial,sans-serif;color:#141414">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(preheader || '')}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F7F6F2"><tr><td align="center" style="padding:28px 14px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:580px">
<tr><td style="padding:0 4px 16px"><table role="presentation" cellpadding="0" cellspacing="0"><tr>
<td><img src="${logo}" width="40" height="40" alt="" style="display:block;border-radius:10px"></td>
<td style="padding-left:10px;font-size:22px;font-weight:800;letter-spacing:-0.6px;color:#141414">coach kris<span style="color:#FF6B00">.</span></td></tr></table></td></tr>
<tr><td style="background:#FFEBD6;border-radius:24px;padding:28px 26px">
${eyebrow ? `<div style="display:inline-block;background:#FFFFFF;border-radius:999px;padding:6px 12px;font-size:12px;font-weight:700;color:#CC5500;margin-bottom:14px">${esc(eyebrow)}</div>` : ''}
<div style="font-size:30px;line-height:1.08;font-weight:800;letter-spacing:-1px;color:#141414;margin-bottom:12px">${title}</div>
<div style="font-size:16px;line-height:1.6;color:#3A3732">${intro}</div>
${cardRows ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:20px"><tr>${cardRows}</tr></table>` : ''}
${button ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:22px"><tr><td style="background:#FF6B00;border-radius:999px"><a href="${esc(button.url)}" style="display:inline-block;padding:14px 26px;font-size:16px;font-weight:700;color:#FFFFFF;text-decoration:none">${esc(button.label)}</a></td></tr></table>` : ''}
</td></tr>
${after || ''}
<tr><td style="padding:18px 4px 0;font-size:12px;line-height:1.6;color:#6E6A63;text-align:center">${footerNote ? esc(footerNote) + '<br>' : ''}coach kris. · Life, longevity &amp; business coaching · coachkris.co.uk</td></tr>
</table></td></tr></table></body></html>`;
}

module.exports = {
  emailShell,
  OWNER_EMAIL_DEFAULT, b64url, seal, open, clean, normaliseName, initials, sha256, isEmail, esc,
  siteOrigin, clientIp, readBody, send, sendEmail
};
