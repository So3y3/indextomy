// POST /api/contract-link
// Called by the contract generator (agreement.html). Needs ADMIN_KEY.
// Body: { key, contract: { lang, name, email, pkg, fee, terms, date } }
// Returns: { url } — a locked link the client opens to read and sign.

const crypto = require('crypto');
const C = require('./_contract');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return C.send(res, 405, { error: 'Use POST.' });
  try {
    const body = await C.readBody(req);
    const adminKey = process.env.ADMIN_KEY;
    if (!adminKey) return C.send(res, 503, { error: 'Signing is not set up yet: ADMIN_KEY is missing.' });
    const given = Buffer.from(String(body.key || ''));
    const want = Buffer.from(adminKey);
    if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) {
      return C.send(res, 401, { error: 'Wrong admin key.' });
    }

    const c = body.contract || {};
    const lang = 'en'; // online signing is English only
    const contract = {
      v: 1,
      id: 'CK-' + new Date().toISOString().slice(0, 10).replace(/-/g, '') + '-' + crypto.randomBytes(3).toString('hex').toUpperCase(),
      lang,
      name: C.clean(c.name, 120),
      email: C.clean(c.email, 200).toLowerCase(),
      pkg: C.clean(c.pkg, 400),
      fee: C.clean(c.fee, 40),
      terms: C.clean(c.terms, 900),
      date: C.clean(c.date, 60),
      created: new Date().toISOString()
    };
    if (!contract.name) return C.send(res, 400, { error: 'Add the client’s full name first.' });
    if (!C.isEmail(contract.email)) return C.send(res, 400, { error: 'Add a valid client email so they receive their signed copy.' });
    if (!contract.pkg || !contract.fee) return C.send(res, 400, { error: 'Choose a package first.' });

    const t = C.seal(contract);
    const url = C.siteOrigin(req) + '/contract.html?t=' + t;

    // Optional: email the link straight to the client
    let emailed = false;
    if (body.send === true) {
      const first = C.esc(contract.name.split(' ')[0]);
      const owner = process.env.OWNER_EMAIL || C.OWNER_EMAIL_DEFAULT;
      await C.sendEmail({
        to: contract.email,
        replyTo: owner,
        subject: 'Your coaching agreement is ready to sign',
        text: `Hi ${contract.name.split(' ')[0]},\n\nYour coaching agreement for ${contract.pkg} (${contract.fee}) is ready. Read it and sign here:\n${url}\n\nAny questions, just reply to this email.\n\nKris`,
        html: `<!doctype html><html><body style="margin:0;background:#F7F6F2;font-family:Helvetica,Arial,sans-serif;color:#141414">
<div style="max-width:560px;margin:0 auto;padding:28px 20px">
<div style="font-size:24px;font-weight:800;letter-spacing:-0.5px">coach kris<span style="color:#FF6B00">.</span></div>
<div style="background:#FFFFFF;border-radius:16px;padding:26px;margin-top:16px;font-size:15px;line-height:1.6">
<p style="margin:0 0 14px">Hi ${first},</p>
<p style="margin:0 0 14px">Your coaching agreement is ready. Have a read through, and when you're happy, sign it at the bottom of the page. It takes about a minute.</p>
<table style="border-collapse:collapse;width:100%;margin:6px 0 18px;font-size:14px">
<tr><td style="padding:6px 0;color:#6E6A63">Package</td><td style="padding:6px 0;text-align:right;font-weight:700">${C.esc(contract.pkg)}</td></tr>
<tr><td style="padding:6px 0;color:#6E6A63;border-top:1px solid #EAE7E0">Total</td><td style="padding:6px 0;text-align:right;font-weight:700;border-top:1px solid #EAE7E0">${C.esc(contract.fee)}</td></tr></table>
<p style="margin:0 0 20px"><a href="${C.esc(url)}" style="display:inline-block;background:#FF6B00;color:#FFFFFF;text-decoration:none;font-weight:700;padding:13px 24px;border-radius:999px">Read and sign your agreement</a></p>
<p style="margin:0">Any questions, just reply to this email.<br><br>Kris</p></div>
<p style="font-size:11px;color:#6E6A63;text-align:center;margin-top:16px">coachkris.co.uk · hello.coachkris@gmail.com</p>
</div></body></html>`
      });
      emailed = true;
    }
    return C.send(res, 200, { id: contract.id, url, emailed });
  } catch (e) {
    return C.send(res, e.status || 500, { error: e.message || 'Something went wrong.' });
  }
};
