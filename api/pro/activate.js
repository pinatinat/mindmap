const { activateProCode, normalizeEmail } = require('../../lib/pro-store');
const { verifiedAccountUidFromRequest } = require('../../lib/auth');
const { getFirestore } = require('../../lib/firebase');
const { enforceActivationRateLimit, redemptionFailuresAllowed, recordRedemptionFailure, clientIp } = require('../../lib/rate-limit');
const { sendJson, readBody, httpError, run } = require('../../lib/http');

const MISMATCH = "That code and email don't match. Check both and try again.";
const HOUR_LIMIT = 'Too many tries. Wait an hour and try again.';

async function handleActivate(req, res, deps = {}) {
    if (req.method === 'OPTIONS') {
        sendJson(res, 204, {});
        return;
    }
    if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: 'Method not allowed' });
        return;
    }
    await run(res, async () => {
        const body = readBody(req);
        if (body === null) throw httpError(400, 'Invalid JSON');
        const account = await verifiedAccountUidFromRequest(req, deps);
        const db = deps.db || getFirestore();
        const limit = deps.enforceRateLimit || enforceActivationRateLimit;
        const ip = (deps.clientIp || clientIp)(req);
        const decision = await limit(db, { ip, code: body.code, now: deps.now });
        if (!decision || decision.allowed === false) {
            sendJson(res, 429, { ok: false, error: 'Too many tries. Wait a minute and try again.' });
            return;
        }
        const hour = deps.redemptionFailuresAllowed || redemptionFailuresAllowed;
        const hourDecision = await hour(db, { uid: account.uid, ip, now: deps.now });
        if (!hourDecision || hourDecision.allowed === false) {
            sendJson(res, 429, { ok: false, error: HOUR_LIMIT });
            return;
        }
        const recordFailure = deps.recordRedemptionFailure || recordRedemptionFailure;
        const typed = normalizeEmail(body.email || account.email);
        if (!typed || typed !== account.email) {
            await recordFailure(db, { uid: account.uid, ip, now: deps.now });
            sendJson(res, 403, { ok: false, error: MISMATCH });
            return;
        }
        const result = await activateProCode(db, {
            email: account.email,
            code: body.code,
            deviceId: body.deviceId,
            uid: account.uid,
            boundUid: account.uid,
            path: 'activate'
        });
        if (!result.ok) {
            await recordFailure(db, { uid: account.uid, ip, now: deps.now });
            sendJson(res, result.status || 400, { ok: false, error: result.error });
            return;
        }
        sendJson(res, 200, { ok: true, email: result.email, code: result.code, already: !!result.already });
    });
}

module.exports = (req, res) => handleActivate(req, res);
module.exports.handleActivate = handleActivate;
module.exports.HOUR_LIMIT = HOUR_LIMIT;
