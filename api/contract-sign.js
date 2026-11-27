// POST /api/contract-sign
// Body: { t, name, agree: true, text, ua }
//   t     the locked contract link token
//   name  the full name the client typed (must match the contract)
//   text  the exact agreement wording the client saw (stored as a fingerprint + in the emails)
// Emails a signed copy to the client and to the coach, and returns a signed receipt.

const C = require('./_contract');

const SUBJECTS = {
  en: 'Your signed coaching agreement',
  es: 'Tu acuerdo de coaching firmado',
  sk: 'Váš podpísaný koučingový dohovor'
};
const INTRO = {
  en: n => `Hi ${n},<br><br>Thank you for signing. Your coaching agreement is attached below for your records. I'm really looking forward to working with you.<br><br>Kris`,
  es: n => `Hola ${n},<br><br>Gracias por firmar. Abajo tienes tu acuerdo de coaching para tus archivos. Tengo muchas ganas de empezar a trabajar contigo.<br><br>Kris`,
  sk: n => `Dobrý deň, ${n},<br><br>ďakujem za podpis. Nižšie nájdete svoj koučingový dohovor pre vaše záznamy. Teším sa na našu spoluprácu.<br><br>Kris`
};

function recordTable(rec, contract) {
  const rows = [
    ['Agreement ID', rec.id],
    ['Client', contract.name + ' · ' + contract.email],
    ['Package', contract.pkg],
    ['Total', contract.fee],
    ['Payment', contract.terms],
    ['Signed as', rec.typedName + ' (' + rec.initials + ')'],
    ['Agreed to terms', 'Yes, by ticking the agreement box'],
    ['Signed at (UTC)', rec.signedAt],
    ['IP address', rec.ip],
    ['Device', rec.ua],
    ['Document fingerprint (SHA-256)', rec.hash]
  ];
  return '<table style="border-collapse:collapse;width:100%;font-size:13px">' + rows.map(([k, v]) =>
    `<tr><td style="padding:6px 10px;border-bottom:1px solid #EAE7E0;color:#6E6A63;white-space:nowrap;vertical-align:top">${C.esc(k)}</td>` +
    `<td style="padding:6px 10px;border-bottom:1px solid #EAE7E0;color:#141414;word-break:break-word">${C.esc(v)}</td></tr>`).join('') + '</table>';
}

function emailHtml(intro, rec, contract, text, viewUrl) {
  return `<!doctype html><html><body style="margin:0;background:#F7F6F2;font-family:Helvetica,Arial,sans-serif;color:#141414">
<div style="max-width:640px;margin:0 auto;padding:28px 20px">
<div style="font-size:24px;font-weight:800;letter-spacing:-0.5px">coach kris<span style="color:#FF6B00">.</span></div>
<div style="background:#FFFFFF;border-radius:16px;padding:24px;margin-top:16px;font-size:15px;line-height:1.6">${intro}
<p style="margin:20px 0 0"><a href="${C.esc(viewUrl)}" style="display:inline-block;background:#141414;color:#FFFFFF;text-decoration:none;font-weight:700;padding:12px 20px;border-radius:999px">View or download the signed agreement</a></p></div>
<div style="background:#FFFFFF;border-radius:16px;padding:20px 14px;margin-top:16px">
<div style="font-weight:800;font-size:15px;padding:0 10px 10px">Signing record</div>${recordTable(rec, contract)}</div>
<div style="background:#FFFFFF;border-radius:16px;padding:24px;margin-top:16px;font-size:12px;line-height:1.6;color:#242220;white-space:pre-wrap">${C.esc(text)}</div>
<p style="font-size:11px;color:#6E6A63;text-align:center;margin-top:16px">coachkris.co.uk · hello.coachkris@gmail.com</p>
</div></body></html>`;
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
    const text = C.clean(body.text, 60000) || '';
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

    const lang = SUBJECTS[contract.lang] ? contract.lang : 'en';
    const owner = process.env.OWNER_EMAIL || C.OWNER_EMAIL_DEFAULT;
    const plain = text + '\n\n---\nSigned by ' + rec.typedName + ' (' + rec.initials + ') at ' + rec.signedAt + ' UTC\nIP ' + rec.ip + '\nFingerprint ' + rec.hash + '\nView: ' + viewUrl;

    await C.sendEmail({
      to: contract.email,
      subject: SUBJECTS[lang] + ' · ' + contract.id,
      html: emailHtml(INTRO[lang](C.esc(contract.name.split(' ')[0])), rec, contract, text, viewUrl),
      text: plain,
      replyTo: owner
    });
    await C.sendEmail({
      to: owner,
      subject: 'Signed: ' + contract.name + ' · ' + contract.pkg + ' · ' + contract.id,
      html: emailHtml(C.esc(contract.name) + ' has signed their coaching agreement.', rec, contract, text, viewUrl),
      text: plain,
      replyTo: contract.email
    });

    return C.send(res, 200, { ok: true, s, signed: rec });
  } catch (e) {
    return C.send(res, e.status || 500, { error: e.message || 'Something went wrong.' });
  }
};
