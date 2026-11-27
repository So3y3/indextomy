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
    const lang = ['en', 'es', 'sk'].includes(c.lang) ? c.lang : 'en';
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
    return C.send(res, 200, { id: contract.id, url: C.siteOrigin(req) + '/contract.html?t=' + t });
  } catch (e) {
    return C.send(res, e.status || 500, { error: e.message || 'Something went wrong.' });
  }
};
