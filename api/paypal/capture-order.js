const { paypalConfig, captureProOrder, readCompletedPurchase } = require('../../lib/paypal');
const { fulfillPurchase } = require('../../lib/fulfill');
const { activateProCode, normalizeEmail } = require('../../lib/pro-store');
const { verifiedAccountUidFromRequest } = require('../../lib/auth');
const { getFirestore } = require('../../lib/firebase');
const { sendJson, readBody, httpError, run } = require('../../lib/http');

async function optionalAccount(req, deps) {
    try {
        return await verifiedAccountUidFromRequest(req, deps);
    } catch (err) {
        if (err && err.status === 503) throw err;
        return null;
    }
}

function activationUid(purchase, account) {
    if (purchase && purchase.uid) return purchase.uid;
    if (!account || !purchase) return '';
    if (normalizeEmail(account.email) !== normalizeEmail(purchase.email)) return '';
    return account.uid;
}

async function handleCaptureOrder(req, res, deps = {}) {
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
        const orderId = body.orderID || body.orderId;
        const config = deps.config || paypalConfig();
        const fetchImpl = deps.fetchImpl || fetch;
        const db = deps.db || getFirestore();
        const account = await optionalAccount(req, deps);
        const order = await captureProOrder(config, fetchImpl, orderId);
        const purchase = readCompletedPurchase(order);
        if (!purchase) throw httpError(402, 'PayPal order is not completed');
        const result = await fulfillPurchase({
            db,
            purchase,
            fetchImpl,
            resendKey: deps.resendKey !== undefined ? deps.resendKey : process.env.RESEND_API_KEY
        });
        const uid = activationUid(purchase, account);
        const payload = Object.assign({}, result);
        if (!uid) {
            sendJson(res, 200, payload);
            return;
        }
        const log = deps.log || ((message, detail) => console.error(message, detail || ''));
        const activate = deps.activateProCode || activateProCode;
        try {
            const activation = await activate(db, {
                email: purchase.email,
                code: result.code,
                deviceId: body.deviceId,
                uid,
                boundUid: uid,
                allowEmptyDevice: true,
                path: 'capture'
            });
            if (!activation || !activation.ok) {
                payload.activationPending = true;
                log('Pro activation pending after capture', {
                    orderId: purchase.orderId,
                    uid,
                    error: activation && activation.error
                });
            } else {
                payload.activated = true;
            }
        } catch (err) {
            payload.activationPending = true;
            log('Pro activation failed after capture', {
                orderId: purchase.orderId,
                uid,
                error: err && err.message
            });
        }
        sendJson(res, 200, payload);
    });
}

module.exports = (req, res) => handleCaptureOrder(req, res);
module.exports.handleCaptureOrder = handleCaptureOrder;
