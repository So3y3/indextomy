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
// Where client replies go (shown as Reply-To on client emails)
const REPLY_TO = process.env.REPLY_TO || 'hello@coachkris.co.uk';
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
// Mirrors coachkris.co.uk: paper ground, white 28px cards with a soft line, wordmark, orange kicker, orange highlight.
// Tables and inline styles only, so it holds up in Gmail, Outlook and Apple Mail.
function emailShell({ preheader, kicker, title, intro, price, pkg, terms, button, after, footerNote }) {
  const ff = "'Helvetica Neue',Helvetica,Arial,sans-serif";
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"></head>
<body style="margin:0;padding:0;background:#F7F6F2;font-family:${ff};color:#141414">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(preheader || '')}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F7F6F2"><tr><td align="center" style="padding:24px 14px 32px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px">
<tr><td style="padding:0 0 14px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#FFFFFF;border:1.5px solid #EAE7E0;border-radius:999px"><tr>
<td style="padding:14px 24px;font-size:20px;font-weight:800;letter-spacing:-0.5px;color:#141414">coach kris<span style="color:#FF6B00">.</span></td>
<td align="right" style="padding:10px 12px"><span style="display:inline-block;background:#141414;color:#FFFFFF;font-size:13px;font-weight:600;padding:9px 16px;border-radius:999px">${esc(kicker || '')}</span></td></tr></table></td></tr>
<tr><td style="background:#FFFFFF;border:1.5px solid #EAE7E0;border-radius:28px;padding:34px 30px">
<div style="font-size:11px;font-weight:700;letter-spacing:1.6px;text-transform:uppercase;color:#CC5500;margin-bottom:16px"><span style="display:inline-block;width:22px;height:3px;background:#FF6B00;border-radius:2px;vertical-align:middle;margin-right:8px"></span>Your coaching agreement</div>
<div style="font-size:34px;line-height:1.08;font-weight:800;letter-spacing:-1px;color:#141414;margin-bottom:16px">${title}</div>
<div style="font-size:16px;line-height:1.6;color:#6E6A63">${intro}</div>
${price ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:24px;border-top:1.5px solid #EAE7E0"><tr><td style="padding-top:20px">
<div style="font-size:11px;font-weight:700;letter-spacing:1.6px;text-transform:uppercase;color:#CC5500;margin-bottom:8px">Your package</div>
<div style="font-size:44px;line-height:1;font-weight:800;color:#FF6B00;letter-spacing:-1px">${esc(price)}</div>
<div style="font-size:18px;line-height:1.3;font-weight:800;color:#141414;margin-top:10px">${esc(pkg || '')}</div>
${terms ? `<div style="font-size:14px;line-height:1.5;color:#6E6A63;margin-top:6px">${esc(terms)}</div>` : ''}
</td></tr></table>` : ''}
${button ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:26px"><tr><td style="background:#FF6B00;border-radius:999px;box-shadow:0 4px 0 rgba(0,0,0,.3)"><a href="${esc(button.url)}" style="display:inline-block;padding:16px 28px;font-size:16px;font-weight:800;color:#FFFFFF;text-decoration:none">${esc(button.label)} &rarr;</a></td></tr></table>` : ''}
</td></tr>
${after || ''}
<tr><td style="padding-top:14px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#141414;border-radius:28px"><tr><td align="center" style="padding:30px 24px">
<div style="font-size:24px;font-weight:800;color:#F4F1E8;letter-spacing:-0.5px">Stuck doesn't scare me.</div>
<div style="font-size:16px;font-weight:800;color:#FF6B00;margin-top:6px">It just gives us somewhere to start.</div></td></tr></table></td></tr>
<tr><td style="padding:16px 8px 0;font-size:12px;line-height:1.6;color:#6E6A63;text-align:center">${footerNote ? esc(footerNote) + '<br>' : ''}coach kris. · Life · Longevity · Business coaching, online by video, worldwide · <a href="https://www.coachkris.co.uk" style="color:#6E6A63">coachkris.co.uk</a></td></tr>
</table></td></tr></table></body></html>`;
}

module.exports = {
  emailShell,
  OWNER_EMAIL_DEFAULT, REPLY_TO, b64url, seal, open, clean, normaliseName, initials, sha256, isEmail, esc,
  siteOrigin, clientIp, readBody, send, sendEmail
};
