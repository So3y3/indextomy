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
        replyTo: C.REPLY_TO,
        subject: 'Your coaching agreement is ready to sign',
        text: `Hi ${contract.name.split(' ')[0]},\n\nYour coaching agreement for ${contract.pkg} (${contract.fee}) is ready. Read it and sign here:\n${url}\n\nAny questions, just reply to this email.\n\nKris`,
        html: C.emailShell({
          preheader: 'Your coaching agreement is ready. It takes about a minute to sign.',
          kicker: 'Ready to sign',
          title: `Hi ${first},<br><span style="background:#FF6B00;color:#FFFFFF;padding:0 8px;border-radius:10px 7px 10px 7px">let’s make it official.</span>`,
          intro: 'Your coaching agreement is ready. Have a read through, and when you’re happy, sign it at the bottom of the page. It takes about a minute.',
          price: contract.fee, pkg: contract.pkg, terms: contract.terms,
          button: { url, label: 'Read and sign your agreement' },
          footerNote: 'Any questions? Just reply to this email.'
        })
      });
      emailed = true;
    }
    return C.send(res, 200, { id: contract.id, url, emailed });
  } catch (e) {
    return C.send(res, e.status || 500, { error: e.message || 'Something went wrong.' });
  }
};
