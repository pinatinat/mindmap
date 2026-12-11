const { paypalConfig, purchaseFromPayPalReference } = require('../../lib/paypal');
const { fulfillPurchase } = require('../../lib/fulfill');
const { activateProCode, normalizeEmail } = require('../../lib/pro-store');
const { verifiedAccountUidFromRequest } = require('../../lib/auth');
const { getFirestore } = require('../../lib/firebase');
const { sendJson, readBody, httpError, run } = require('../../lib/http');
const { enforceActivationRateLimit, redemptionFailuresAllowed, recordRedemptionFailure, clientIp } = require('../../lib/rate-limit');

const RECOVER_NEED_BOTH = 'Enter the PayPal transaction ID and the email you paid with.';
const RECOVER_MISMATCH = "That transaction ID and email don't match.";
const RECOVER_SUPPORT = 'This payment is linked to a different Google account. Contact support@omnimindmap.app and we will move OmniMind Pro to your account.';
const HOUR_LIMIT = 'Too many tries. Wait an hour and try again.';

async function handleRecoverOrder(req, res, deps = {}) {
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
        const reference = String(body.reference || body.orderID || body.orderId || body.captureId || '').trim();
        const email = normalizeEmail(body.email);
        const idOk = reference && !reference.includes('@');
        if (!idOk || !email) throw httpError(400, RECOVER_NEED_BOTH);
        const account = await verifiedAccountUidFromRequest(req, deps);
        const db = deps.db || getFirestore();
        const ip = (deps.clientIp || clientIp)(req);
        const limit = await (deps.enforceRateLimit || enforceActivationRateLimit)(db, { ip, code: reference, now: deps.now });
        if (!limit.allowed) throw httpError(429, 'Too many attempts. Try again in a minute.');
        const hour = await (deps.redemptionFailuresAllowed || redemptionFailuresAllowed)(db, { uid: account.uid, ip, now: deps.now });
        if (!hour || hour.allowed === false) throw httpError(429, HOUR_LIMIT);
        const recordFailure = deps.recordRedemptionFailure || recordRedemptionFailure;
        const config = deps.config || paypalConfig();
        const fetchImpl = deps.fetchImpl || fetch;
        const purchase = await purchaseFromPayPalReference(config, fetchImpl, reference);
        if (!purchase || !purchase.email || normalizeEmail(purchase.email) !== email) {
            await recordFailure(db, { uid: account.uid, ip, now: deps.now });
            throw httpError(403, RECOVER_MISMATCH);
        }
        const unbound = !purchase.uid;
        const emailMatchesAccount = normalizeEmail(account.email) === normalizeEmail(purchase.email);
        if (!emailMatchesAccount) {
            await recordFailure(db, { uid: account.uid, ip, now: deps.now });
            throw httpError(403, RECOVER_SUPPORT);
        }
        if (purchase.uid && purchase.uid !== account.uid) {
            await recordFailure(db, { uid: account.uid, ip, now: deps.now });
            throw httpError(403, RECOVER_SUPPORT);
        }
        const result = await fulfillPurchase({
            db,
            purchase: Object.assign({}, purchase, { uid: purchase.uid || (unbound ? account.uid : '') }),
            fetchImpl,
            resendKey: deps.resendKey !== undefined ? deps.resendKey : process.env.RESEND_API_KEY
        });
        const payload = Object.assign({}, result);
        const log = deps.log || ((message, detail) => console.error(message, detail || ''));
        const activate = deps.activateProCode || activateProCode;
        try {
            const activation = await activate(db, {
                email: purchase.email,
                code: result.code,
                deviceId: body.deviceId,
                uid: account.uid,
                boundUid: account.uid,
                allowEmptyDevice: true,
                path: 'recover'
            });
            if (!activation || !activation.ok) {
                if (activation && activation.boundConflict) {
                    throw httpError(403, activation.error || RECOVER_SUPPORT);
                }
                payload.activationPending = true;
                log('Pro activation pending after recover', {
                    orderId: purchase.orderId,
                    uid: account.uid,
                    error: activation && activation.error
                });
            } else {
                payload.activated = true;
            }
        } catch (err) {
            if (err && err.status === 403) throw err;
            payload.activationPending = true;
            log('Pro activation failed after recover', {
                orderId: purchase.orderId,
                uid: account.uid,
                error: err && err.message
            });
        }
        sendJson(res, 200, payload);
    });
}

module.exports = (req, res) => handleRecoverOrder(req, res);
module.exports.handleRecoverOrder = handleRecoverOrder;
module.exports.RECOVER_NEED_BOTH = RECOVER_NEED_BOTH;
module.exports.RECOVER_MISMATCH = RECOVER_MISMATCH;
module.exports.RECOVER_SUPPORT = RECOVER_SUPPORT;
