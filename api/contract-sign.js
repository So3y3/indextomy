// POST /api/contract-sign
// Body: { t, name, agree: true, text, ua }
//   t     the locked contract link token
//   name  the full name the client typed (must match the contract)
//   text  the exact agreement wording the client saw (stored as a fingerprint + in the emails)
// Emails a signed copy to the client and to the coach, and returns a signed receipt.

const C = require('./_contract');

const SUBJECT = 'Your signed coaching agreement';
const INTRO = n => `Hi ${n}, thank you for signing. Your agreement and the signing record are below for your records. I’m really looking forward to working with you.<br><br>Kris`;

// Friendly date like "27 November 2026 at 16:58 (UK time)"
function ukTime(iso) {
  try {
    const d = new Date(iso);
    const date = d.toLocaleDateString('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'long', year: 'numeric' });
    const time = d.toLocaleTimeString('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit' });
    return date + ' at ' + time + ' (UK time)';
  } catch (e) { return iso; }
}

function rowsTable(rows) {
  return '<table style="border-collapse:collapse;width:100%;font-size:13px">' + rows.map(([k, v]) =>
    `<tr><td style="padding:6px 10px;border-bottom:1px solid #EAE7E0;color:#6E6A63;white-space:nowrap;vertical-align:top">${C.esc(k)}</td>` +
    `<td style="padding:6px 10px;border-bottom:1px solid #EAE7E0;color:#141414;word-break:break-word">${C.esc(v)}</td></tr>`).join('') + '</table>';
}

// What the client sees: short and human. The full technical record goes to Kris only.
function clientRecordTable(rec) {
  return rowsTable([
    ['Agreement ID', rec.id],
    ['Signed by', rec.typedName],
    ['Signed on', ukTime(rec.signedAt)]
  ]);
}

function recordTable(rec, contract) {
  const rows = [
    ['Agreement ID', rec.id],
    ['Client', contract.name + ' · ' + contract.email],
    ['Package', contract.pkg],
    ['Total', contract.fee],
    ['Payment', contract.terms],
    ['Signed as', rec.typedName + ' (' + rec.initials + ')'],
    ['Agreed to terms', 'Yes, by ticking the agreement box'],
    ['Signed at', ukTime(rec.signedAt) + ' · ' + rec.signedAt + ' UTC'],
    ['IP address', rec.ip],
    ['Device', rec.ua],
    ['Document fingerprint (SHA-256)', rec.hash]
  ];
  return rowsTable(rows);
}

// Turn the plain agreement text into tidy, readable email HTML:
// short title-like lines become headings, "Label: text" lines get a bold label, everything else is a paragraph.
function formatAgreement(text) {
  let lines = String(text).split(/\n+/).map(l => l.trim()).filter(Boolean);
  const start = lines.findIndex(l => /^Agreement for /i.test(l));
  if (start > 0) lines = lines.slice(start);
  const P = (inner) => `<p style="margin:0 0 10px;font-size:14px;line-height:1.65;color:#3A3732">${inner}</p>`;
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i], e = C.esc(line);
    if (i === 0) { out.push(`<div style="font-size:22px;line-height:1.2;font-weight:800;color:#141414;margin:4px 0 14px">${e}<span style="color:#FF6B00">.</span></div>`); continue; }
    // "THE COACH / name / role" blocks become one tidy line
    const isLabel = l => l && l.length < 45 && /[A-Z]/.test(l) && l === l.toUpperCase() && !/^[\d£€$]/.test(l);
    if (isLabel(line) && !/\d/.test(line) && lines[i + 1] && (!isLabel(lines[i + 1]) || /\d/.test(lines[i + 1]))) {
      const name = C.esc(lines[i + 1]);
      const role = /^THE (COACH|CLIENT)$/i.test(line) && lines[i + 2] && !isLabel(lines[i + 2]) && lines[i + 2].length < 40 ? C.esc(lines[i + 2]) : '';
      out.push(P(`<span style="font-size:11px;font-weight:700;letter-spacing:1.2px;color:#6E6A63">${e}</span><br><strong style="color:#141414;font-size:15px">${name}</strong>${role ? ' · ' + role : ''}`));
      i += role ? 2 : 1;
      continue;
    }
    const m = line.match(/^([^:]{3,60}):\s+(.+)$/);
    if (m) { out.push(P(`<strong style="color:#141414">${C.esc(m[1])}:</strong> ${C.esc(m[2])}`)); continue; }
    if (/:$/.test(line) && line.length < 70) { out.push(P(`<strong style="color:#141414">${e}</strong>`)); continue; }
    const isHeading = line.length < 70 && !/[.,;]$/.test(line) && /^[A-Z]/.test(line) && line.split(' ').length <= 8 && !/^(Date|Fecha|Kristian Sokol ·)/.test(line);
    if (isHeading) {
      out.push(`<div style="font-size:15px;font-weight:800;color:#141414;margin:22px 0 8px"><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:#FF6B00;margin-right:8px;vertical-align:middle"></span>${e}</div>`);
      continue;
    }
    out.push(P(e));
  }
  return out.join('');
}

function emailHtml(intro, rec, contract, text, viewUrl, origin, forOwner) {
  const box = inner => `<tr><td style="padding-top:14px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#FFFFFF;border:1.5px solid #EAE7E0;border-radius:28px"><tr><td style="padding:24px 20px">${inner}</td></tr></table></td></tr>`;
  const tag = t => `<div style="font-size:11px;font-weight:700;letter-spacing:1.6px;text-transform:uppercase;color:#CC5500;margin:0 10px 10px">${t}</div>`;
  const after = (forOwner ? box(tag('Signing record') + recordTable(rec, contract)) : box(tag('Your signature') + clientRecordTable(rec))) +
    box(tag('Your agreement') + `<div style="padding:0 10px">${formatAgreement(text)}</div>`);
  return C.emailShell({
    preheader: forOwner ? contract.name + ' signed their agreement.' : 'Your signed coaching agreement, for your records.',
    kicker: forOwner ? 'New signature' : 'Signed',
    title: forOwner ? `${C.esc(contract.name)}<br><span style="background:#FF6B00;color:#FFFFFF;padding:0 8px;border-radius:10px 7px 10px 7px">has signed.</span>`
                    : `Signed.<br><span style="background:#FF6B00;color:#FFFFFF;padding:0 8px;border-radius:10px 7px 10px 7px">Let’s go get it.</span>`,
    intro,
    price: contract.fee, pkg: contract.pkg, terms: contract.terms,
    button: { url: viewUrl, label: 'View or download the signed agreement' },
    after,
    footerNote: forOwner ? '' : 'Any questions? Just reply to this email.'
  });
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') return C.send(res, 405, { error: 'Use POST.' });
  try {
    const body = await C.readBody(req);
    const contract = C.open(body.t);
    if (!contract) return C.send(res, 400, { error: 'This signing link is not valid. Please ask Kris for a new one.' });
    if (body.agree !== true) return C.send(res, 400, { error: 'Please tick the box to agree before signing.' });

    const typed = C.clean(body.name, 120);
    if (!typed || C.normaliseName(typed) !== C.normaliseName(contract.name)) {
      return C.send(res, 400, { error: 'Please type your full name exactly as it appears on the agreement: ' + contract.name });
    }
    // keep line breaks so the agreement stays readable; strip other control characters
    const text = String(body.text == null ? '' : body.text).replace(/\r/g, '').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ')
      .split('\n').map(l => l.replace(/\s+/g, ' ').trim()).filter(l => l && !/^Page \d of \d$/i.test(l)).join('\n').slice(0, 60000);
    if (text.length < 500) return C.send(res, 400, { error: 'The agreement did not load fully. Please refresh the page and try again.' });

    const rec = {
      v: 1,
      id: contract.id,
      typedName: typed,
      initials: C.initials(typed),
      signedAt: new Date().toISOString(),
      ip: C.clean(C.clientIp(req), 80),
      ua: C.clean(body.ua || req.headers['user-agent'] || 'unknown', 300),
      hash: C.sha256(body.t + '\n' + text)
    };
    const s = C.seal(rec);
    const viewUrl = C.siteOrigin(req) + '/contract.html?t=' + body.t + '&s=' + s;

    const owner = process.env.OWNER_EMAIL || C.OWNER_EMAIL_DEFAULT;
    const plain = text + '\n\n---\nSigned by ' + rec.typedName + ' on ' + ukTime(rec.signedAt) + '\nAgreement ID ' + rec.id + '\nView: ' + viewUrl;
    const plainOwner = text + '\n\n---\nSigned by ' + rec.typedName + ' (' + rec.initials + ') at ' + rec.signedAt + ' UTC\nIP ' + rec.ip + '\nFingerprint ' + rec.hash + '\nView: ' + viewUrl;

    await C.sendEmail({
      to: contract.email,
      subject: SUBJECT + ' · ' + contract.id,
      html: emailHtml(INTRO(C.esc(contract.name.split(' ')[0])), rec, contract, text, viewUrl, C.siteOrigin(req), false),
      text: plain,
      replyTo: C.REPLY_TO
    });
    await C.sendEmail({
      to: owner,
      subject: 'Signed: ' + contract.name + ' · ' + contract.pkg + ' · ' + contract.id,
      html: emailHtml('Signed copy and full signing record below. A copy has also gone to ' + C.esc(contract.email) + '.', rec, contract, text, viewUrl, C.siteOrigin(req), true),
      text: plainOwner,
      replyTo: contract.email
    });

    return C.send(res, 200, { ok: true, s, signed: rec });
  } catch (e) {
    return C.send(res, e.status || 500, { error: e.message || 'Something went wrong.' });
  }
};
