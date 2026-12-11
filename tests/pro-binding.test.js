const test = require('node:test');
const assert = require('node:assert/strict');
const { issueProCode, activateProCode, SUPPORT_MOVE_PRO } = require('../lib/pro-store');
const { readCompletedPurchase, getOrder, encodeProCustomId, OMNIMIND_PRO } = require('../lib/paypal');
const { handleCaptureOrder } = require('../api/paypal/capture-order');
const { handleRecoverOrder, RECOVER_SUPPORT } = require('../api/paypal/recover-order');
const { handleActivate } = require('../api/pro/activate');
const { createMemoryDb } = require('./memory-db');

const config = {
    clientId: 'client',
    secret: 'secret',
    webhookId: 'WH-TEST',
    mode: 'sandbox',
    base: 'https://api-m.sandbox.paypal.com'
};

function mockRes() {
    return {
        statusCode: 0,
        headers: {},
        body: '',
        setHeader(key, value) { this.headers[key] = value; },
        end(text) {
            this.body = text || '';
            this.json = this.body ? JSON.parse(this.body) : {};
        }
    };
}

function google(uid, email) {
    return async () => ({
        uid,
        email,
        email_verified: true,
        firebase: { sign_in_provider: 'google.com' }
    });
}

function completedOrder(overrides = {}) {
    return {
        id: 'ORDER1',
        status: 'COMPLETED',
        payer: { email_address: 'Buyer@Example.com' },
        purchase_units: [{
            custom_id: 'omnimind_pro',
            payments: {
                captures: [{
                    id: 'CAP1',
                    status: 'COMPLETED',
                    amount: { currency_code: 'USD', value: OMNIMIND_PRO.priceUsd }
                }]
            }
        }],
        ...overrides
    };
}

test('readCompletedPurchase accepts custom_id on the capture and the payment source email', () => {
    const onCapture = completedOrder();
    delete onCapture.purchase_units[0].custom_id;
    onCapture.purchase_units[0].payments.captures[0].custom_id = encodeProCustomId('uid-capture');
    const fromCapture = readCompletedPurchase(onCapture);
    assert.equal(fromCapture.uid, 'uid-capture');
    assert.equal(fromCapture.email, 'buyer@example.com');

    const fromSource = completedOrder();
    delete fromSource.payer;
    fromSource.payment_source = { paypal: { email_address: 'Payer@Example.com' } };
    assert.equal(readCompletedPurchase(fromSource).email, 'payer@example.com');

    const wrong = completedOrder();
    wrong.purchase_units[0].custom_id = 'something_else';
    wrong.purchase_units[0].payments.captures[0].custom_id = 'omnimind_pro|uid=nope';
    assert.equal(readCompletedPurchase(wrong), null);
});

test('getOrder reports a missing order as 404 and does not treat it as an order', async () => {
    const fetchImpl = async (url) => {
        if (String(url).includes('/v1/oauth2/token')) {
            return { ok: true, json: async () => ({ access_token: 'tok' }) };
        }
        return { ok: false, status: 404, json: async () => ({ name: 'RESOURCE_NOT_FOUND', message: 'The specified resource does not exist.' }) };
    };
    await assert.rejects(() => getOrder(config, fetchImpl, 'MISSING'), (err) => err.status === 404);
});

test('an unbound code binds to the matching Google account and rejects everyone else', async () => {
    const db = createMemoryDb();
    await issueProCode(db, {
        captureId: 'CAP-FREE',
        email: 'buyer@example.com',
        value: OMNIMIND_PRO.priceUsd,
        currency: OMNIMIND_PRO.currency
    }, () => 'OMNI-FREE-CODE');
    const other = await activateProCode(db, {
        email: 'other@example.com',
        code: 'OMNI-FREE-CODE',
        deviceId: 'phone-x',
        uid: 'other-uid',
        boundUid: 'other-uid',
        path: 'activate'
    });
    assert.equal(other.ok, false);
    assert.equal(other.status, 403);
    assert.equal(other.error, "That code and email don't match. Check both and try again.");

    const claimed = await activateProCode(db, {
        email: 'buyer@example.com',
        code: 'OMNI-FREE-CODE',
        uid: 'buyer-uid',
        boundUid: 'buyer-uid',
        allowEmptyDevice: true,
        path: 'activate'
    });
    assert.equal(claimed.ok, true, claimed.error);
    assert.equal(db.docs.get('pro_codes/OMNI-FREE-CODE').boundUid, 'buyer-uid');
    assert.equal(db.docs.get('users/buyer-uid').plan, 'omnimind_pro');
    assert.equal(db.docs.get('users/buyer-uid').maxMaps, 50);

    const stolen = await activateProCode(db, {
        email: 'buyer@example.com',
        code: 'OMNI-FREE-CODE',
        deviceId: 'phone-y',
        uid: 'thief',
        boundUid: 'thief',
        path: 'activate'
    });
    assert.equal(stolen.ok, false);
    assert.equal(stolen.boundConflict, true);
    assert.equal(stolen.error, SUPPORT_MOVE_PRO);
    assert.equal(db.docs.has('users/thief'), false);
});

test('manual activate rejects a leaked code and a bound code used by another account', async () => {
    const db = createMemoryDb();
    await issueProCode(db, {
        captureId: 'CAP-BOUND',
        email: 'buyer@example.com',
        uid: 'owner-uid',
        value: OMNIMIND_PRO.priceUsd,
        currency: OMNIMIND_PRO.currency
    }, () => 'OMNI-BOUND-11');
    const leaked = mockRes();
    await handleActivate({
        method: 'POST',
        body: { email: 'buyer@example.com', code: 'OMNI-BOUND-11', deviceId: 'phone' }
    }, leaked, { db });
    assert.equal(leaked.statusCode, 401);

    const other = mockRes();
    await handleActivate({
        method: 'POST',
        headers: { Authorization: 'Bearer other' },
        body: { email: 'buyer@example.com', code: 'OMNI-BOUND-11', deviceId: 'phone' }
    }, other, { db, verifyIdToken: google('other-uid', 'buyer@example.com') });
    assert.equal(other.statusCode, 403);
    assert.equal(other.json.error, SUPPORT_MOVE_PRO);
    assert.equal(db.docs.has('users/other-uid'), false);

    const owner = mockRes();
    await handleActivate({
        method: 'POST',
        headers: { Authorization: 'Bearer owner' },
        body: { email: 'buyer@example.com', code: 'OMNI-BOUND-11', deviceId: 'phone' }
    }, owner, { db, verifyIdToken: google('owner-uid', 'buyer@example.com') });
    assert.equal(owner.statusCode, 200, owner.body);
    assert.equal(db.docs.get('users/owner-uid').codeUsed, 'OMNI-BOUND-11');
});

test('recover allows the PayPal email and refuses a different Google account', async () => {
    const purchaseOrder = completedOrder({
        id: 'ORDER-R',
        purchase_units: [{
            custom_id: 'omnimind_pro',
            payments: {
                captures: [{
                    id: 'CAP-R',
                    status: 'COMPLETED',
                    amount: { currency_code: 'USD', value: OMNIMIND_PRO.priceUsd }
                }]
            }
        }]
    });
    const fetchImpl = async (url) => {
        if (String(url).includes('/v1/oauth2/token')) return { ok: true, json: async () => ({ access_token: 'tok' }) };
        if (String(url).includes('/v2/checkout/orders/ORDER-R')) return { ok: true, json: async () => purchaseOrder };
        return { ok: false, status: 404, json: async () => ({ message: 'missing' }) };
    };
    const db = createMemoryDb();
    const req = (extra = {}) => ({
        method: 'POST',
        headers: Object.assign({ Authorization: 'Bearer good', 'x-real-ip': '198.51.100.8' }, extra.headers || {}),
        body: { reference: 'ORDER-R', email: 'buyer@example.com', deviceId: 'tablet-1' }
    });
    const stranger = mockRes();
    await handleRecoverOrder(req(), stranger, {
        config,
        fetchImpl,
        db,
        resendKey: '',
        verifyIdToken: google('stranger', 'other@example.com')
    });
    assert.equal(stranger.statusCode, 403);
    assert.equal(stranger.json.error, RECOVER_SUPPORT);
    assert.equal([...db.docs.keys()].filter((key) => key.startsWith('pro_captures/')).length, 0);

    const owner = mockRes();
    await handleRecoverOrder(req(), owner, {
        config,
        fetchImpl,
        db,
        resendKey: '',
        verifyIdToken: google('owner-uid', 'buyer@example.com')
    });
    assert.equal(owner.statusCode, 200, owner.body);
    assert.equal(owner.json.activated, true);
    assert.equal(db.docs.get('users/owner-uid').plan, 'omnimind_pro');
    assert.equal(db.docs.get('pro_codes/' + owner.json.code).boundUid, 'owner-uid');
});

test('a successful capture does not fail when activation throws', async () => {
    const logs = [];
    const fetchImpl = async (url) => {
        if (String(url).includes('/v1/oauth2/token')) return { ok: true, json: async () => ({ access_token: 'tok' }) };
        if (String(url).includes('/capture')) {
            return { ok: true, json: async () => completedOrder({ id: 'ORDER-PAY' }) };
        }
        return {
            ok: true,
            json: async () => ({
                id: 'ORDER-PAY',
                status: 'APPROVED',
                purchase_units: [{
                    custom_id: encodeProCustomId('buyer-uid'),
                    amount: { currency_code: 'USD', value: OMNIMIND_PRO.priceUsd }
                }]
            })
        };
    };
    const res = mockRes();
    await handleCaptureOrder({
        method: 'POST',
        headers: { Authorization: 'Bearer good' },
        body: { orderID: 'ORDER-PAY', deviceId: 'dev-1' }
    }, res, {
        config,
        fetchImpl,
        db: createMemoryDb(),
        resendKey: '',
        verifyIdToken: google('buyer-uid', 'buyer@example.com'),
        activateProCode: async () => { throw new Error('firestore down'); },
        log: (message) => logs.push(message)
    });
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(res.json.ok, true);
    assert.equal(res.json.activationPending, true);
    assert.equal(res.json.activated, undefined);
    assert.match(res.json.code, /^OMNI-/);
    assert.equal(logs[0], 'Pro activation failed after capture');
});

test('capture grants Pro to the uid stored on the order', async () => {
    const fetchImpl = async (url) => {
        if (String(url).includes('/v1/oauth2/token')) return { ok: true, json: async () => ({ access_token: 'tok' }) };
        if (String(url).includes('/capture')) {
            return {
                ok: true,
                json: async () => completedOrder({
                    id: 'ORDER-UID',
                    purchase_units: [{
                        custom_id: encodeProCustomId('buyer-uid'),
                        payments: {
                            captures: [{
                                id: 'CAP-UID',
                                status: 'COMPLETED',
                                amount: { currency_code: 'USD', value: OMNIMIND_PRO.priceUsd }
                            }]
                        }
                    }]
                })
            };
        }
        return {
            ok: true,
            json: async () => ({
                id: 'ORDER-UID',
                status: 'APPROVED',
                purchase_units: [{
                    custom_id: encodeProCustomId('buyer-uid'),
                    amount: { currency_code: 'USD', value: OMNIMIND_PRO.priceUsd }
                }]
            })
        };
    };
    const db = createMemoryDb();
    const res = mockRes();
    await handleCaptureOrder({
        method: 'POST',
        headers: { Authorization: 'Bearer good' },
        body: { orderID: 'ORDER-UID', deviceId: 'dev-9' }
    }, res, {
        config,
        fetchImpl,
        db,
        resendKey: '',
        verifyIdToken: google('buyer-uid', 'buyer@example.com')
    });
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(res.json.activated, true);
    assert.equal(res.json.activationPending, undefined);
    assert.equal(db.docs.get('users/buyer-uid').plan, 'omnimind_pro');
    assert.equal(db.docs.get('users/buyer-uid').maxMaps, 50);
    assert.equal(db.docs.get('pro_codes/' + res.json.code).boundUid, 'buyer-uid');
    const audits = [...db.docs.keys()].filter((key) => key.startsWith('pro_audit/'));
    assert.equal(db.docs.get(audits[0]).path, 'capture');
    assert.equal(db.docs.get(audits[0]).uid, 'buyer-uid');
});
