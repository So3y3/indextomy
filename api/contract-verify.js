// POST /api/contract-verify
// Body: { t, s? } — checks the contract link (and, if given, the signed receipt) are genuine.
// Returns: { valid, contract, signed? }

const C = require('./_contract');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return C.send(res, 405, { error: 'Use POST.' });
  try {
    const body = await C.readBody(req);
    const contract = C.open(body.t);
    if (!contract) return C.send(res, 200, { valid: false });
    let signed = null;
    if (body.s) {
      const rec = C.open(body.s);
      if (!rec || rec.id !== contract.id) return C.send(res, 200, { valid: false });
      signed = rec;
    }
    return C.send(res, 200, { valid: true, contract, signed });
  } catch (e) {
    return C.send(res, e.status || 500, { error: e.message || 'Something went wrong.' });
  }
};
