const test = require('node:test');
const assert = require('node:assert/strict');
const { issueProCode, activateProCode } = require('../lib/pro-store');
const { handleActivate } = require('../api/pro/activate');
const { sendJson } = require('../lib/http');
const { verifyIdToken } = require('../lib/firebase');
const { enforceActivationRateLimit, clientIp, MAX_ATTEMPTS, REDEEM_FAIL_MAX } = require('../lib/rate-limit');
const { SIGN_IN_ERROR, VERIFY_EMAIL_ERROR } = require('../lib/auth');
const { OMNIMIND_PRO } = require('../lib/paypal');
const { createMemoryDb } = require('./memory-db');

const CODE = 'OMNI-ZZZZ-9999';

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

async function seedCode(db, email = 'buyer@example.com') {
    await issueProCode(db, {
        captureId: 'CAP-' + email,
        email,
        value: OMNIMIND_PRO.priceUsd,
        currency: OMNIMIND_PRO.currency
    }, () => CODE);
}

function activateBody(extra = {}) {
    return {
        method: 'POST',
        headers: extra.headers || {},
        body: {
            email: 'buyer@example.com',
            code: CODE,
            deviceId: extra.deviceId || 'phone-1',
            uid: 'body-uid',
            ...extra.body
        }
    };
}

test('sendJson marks responses as uncached', () => {
    const res = mockRes();
    sendJson(res, 200, { ok: true });
    assert.equal(res.headers['Content-Type'], 'application/json');
    assert.equal(res.headers['Cache-Control'], 'no-store');
});

test('unknown codes and wrong emails share one error', async () => {
    const db = createMemoryDb();
    await seedCode(db);
    const unknown = await activateProCode(db, {
        email: 'buyer@example.com',
        code: 'OMNI-NOPE-0000',
        deviceId: 'phone-1'
    });
    const mismatch = await activateProCode(db, {
        email: 'other@example.com',
        code: CODE,
        deviceId: 'phone-1'
    });
    assert.equal(unknown.status, 403);
    assert.equal(mismatch.status, 403);
    assert.equal(unknown.error, "That code and email don't match. Check both and try again.");
    assert.equal(mismatch.error, unknown.error);
    assert.equal(unknown.ok, false);
});

function googleToken(uid, email, extra = {}) {
    return async (token) => {
        if (extra.capture) extra.capture.token = token;
        if (extra.reject) throw new Error('invalid token');
        return Object.assign({
            uid,
            email,
            email_verified: extra.email_verified !== false,
            firebase: { sign_in_provider: extra.provider || 'google.com' }
        }, extra.decoded || {});
    };
}

test('a request uid does not bind Pro, and a verified Google token does', async () => {
    const db = createMemoryDb();
    await seedCode(db);
    db.docs.set('users/real-uid', { displayName: 'Ada', plan: 'free' });

    const bare = mockRes();
    await handleActivate(activateBody(), bare, { db });
    assert.equal(bare.statusCode, 401);
    assert.equal(bare.json.error, SIGN_IN_ERROR);
    assert.equal(bare.headers['Cache-Control'], 'no-store');
    assert.equal(db.docs.has('users/body-uid'), false);
    assert.equal(db.docs.get('users/real-uid').plan, 'free');

    const unverified = mockRes();
    await handleActivate(activateBody({
        headers: { Authorization: 'Bearer unverified' }
    }), unverified, {
        db,
        verifyIdToken: googleToken('real-uid', 'buyer@example.com', { email_verified: false })
    });
    assert.equal(unverified.statusCode, 403);
    assert.equal(unverified.json.error, VERIFY_EMAIL_ERROR);
    assert.equal(db.docs.get('users/real-uid').plan, 'free');

    const unverifiedPassword = mockRes();
    await handleActivate(activateBody({
        headers: { Authorization: 'Bearer password-new' },
        body: { email: 'new@example.com', code: CODE }
    }), unverifiedPassword, {
        db,
        verifyIdToken: googleToken('new-uid', 'new@example.com', { provider: 'password', email_verified: false })
    });
    assert.equal(unverifiedPassword.statusCode, 403);
    assert.equal(unverifiedPassword.json.error, VERIFY_EMAIL_ERROR);
    assert.equal(db.docs.get('users/real-uid').plan, 'free');

    const anonymous = mockRes();
    await handleActivate(activateBody({
        headers: { Authorization: 'Bearer anon' }
    }), anonymous, {
        db,
        verifyIdToken: googleToken('anon-uid', 'buyer@example.com', { provider: 'anonymous' })
    });
    assert.equal(anonymous.statusCode, 401);
    assert.equal(db.docs.get('users/real-uid').plan, 'free');

    const otherAccount = mockRes();
    await handleActivate(activateBody({
        headers: { authorization: 'Bearer other' }
    }), otherAccount, {
        db,
        verifyIdToken: googleToken('real-uid', 'other@example.com')
    });
    assert.equal(otherAccount.statusCode, 403);
    assert.equal(db.docs.get('users/real-uid').plan, 'free');

    const badToken = mockRes();
    await handleActivate(activateBody({
        headers: { authorization: 'Bearer bad' }
    }), badToken, {
        db,
        verifyIdToken: async () => { throw new Error('invalid token'); }
    });
    assert.equal(badToken.statusCode, 401);
    assert.equal(db.docs.get('users/real-uid').plan, 'free');

    const seen = {};
    const bound = mockRes();
    await handleActivate(activateBody({
        headers: { authorization: 'Bearer good-token' }
    }), bound, {
        db,
        verifyIdToken: googleToken('real-uid', 'Buyer@Example.com', { capture: seen })
    });
    assert.equal(bound.statusCode, 200);
    assert.equal(bound.json.already, false);
    assert.equal(seen.token, 'good-token');
    const profile = db.docs.get('users/real-uid');
    assert.equal(profile.displayName, 'Ada');
    assert.equal(profile.plan, 'omnimind_pro');
    assert.equal(profile.maxMaps, 50);
    assert.equal(profile.codeUsed, CODE);
    assert.match(profile.proActivatedAt, /^\d{4}-\d{2}-\d{2}T/);
    assert.equal(db.docs.get('pro_codes/' + CODE).boundUid, 'real-uid');
    assert.equal(db.docs.has('users/body-uid'), false);
    const audits = [...db.docs.keys()].filter((key) => key.startsWith('pro_audit/'));
    assert.equal(audits.length, 1);
    assert.equal(db.docs.get(audits[0]).uid, 'real-uid');
    assert.equal(db.docs.get(audits[0]).path, 'activate');

    const again = mockRes();
    await handleActivate(activateBody({
        headers: { authorization: 'Bearer good-token' }
    }), again, {
        db,
        verifyIdToken: googleToken('real-uid', 'buyer@example.com')
    });
    assert.equal(again.statusCode, 200);
    assert.equal(again.json.already, true);
});

test('rate limits hold per IP and per code across calls', async () => {
    const db = createMemoryDb();
    const now = 1_700_000_000_000;
    for (let i = 1; i <= MAX_ATTEMPTS; i++) {
        const decision = await enforceActivationRateLimit(db, { ip: '203.0.113.5', code: 'OMNI-AAAA-BBBB', now });
        assert.equal(decision.allowed, true, 'attempt ' + i);
    }
    const blockedIp = await enforceActivationRateLimit(db, { ip: '203.0.113.5', code: 'OMNI-CCCC-DDDD', now });
    assert.equal(blockedIp.allowed, false);
    const otherIpSameCode = await enforceActivationRateLimit(db, { ip: '203.0.113.9', code: 'OMNI-AAAA-BBBB', now });
    assert.equal(otherIpSameCode.allowed, false);
    const reset = await enforceActivationRateLimit(db, {
        ip: '203.0.113.5',
        code: 'OMNI-CCCC-DDDD',
        now: now + 60 * 1000
    });
    assert.equal(reset.allowed, true);

    const keys = [...db.docs.keys()];
    assert.ok(keys.some((key) => key.startsWith('rate_limits/ip_')));
    assert.ok(keys.some((key) => key.startsWith('rate_limits/code_')));
    assert.equal(keys.some((key) => key.includes('203.0.113.5') || key.includes('OMNI-AAAA')), false);
});

test('the activate endpoint returns 429 from the shared limiter', async () => {
    const db = createMemoryDb();
    await seedCode(db);
    const ip = '198.51.100.20';
    const auth = {
        verifyIdToken: googleToken('real-uid', 'buyer@example.com'),
        redemptionFailuresAllowed: async () => ({ allowed: true }),
        recordRedemptionFailure: async () => {}
    };
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
        const res = mockRes();
        await handleActivate({
            method: 'POST',
            headers: { 'x-forwarded-for': ip + ', 10.0.0.1', Authorization: 'Bearer good' },
            body: { email: 'buyer@example.com', code: 'OMNI-NOPE-1111', deviceId: 'phone-' + i }
        }, res, Object.assign({ db, now: 5_000 }, auth));
        assert.equal(res.statusCode, 403, res.body);
        assert.equal(res.json.error, "That code and email don't match. Check both and try again.");
    }
    const limited = mockRes();
    await handleActivate({
        method: 'POST',
        headers: { 'x-forwarded-for': ip, Authorization: 'Bearer good' },
        body: { email: 'buyer@example.com', code: CODE, deviceId: 'phone-new' }
    }, limited, Object.assign({ db, now: 5_000 }, auth));
    assert.equal(limited.statusCode, 429);
    assert.equal(limited.json.ok, false);
    assert.equal(limited.json.error, 'Too many tries. Wait a minute and try again.');
    assert.equal(db.docs.get('pro_codes/' + CODE).devices.length, 0);

    let called = 0;
    const injected = mockRes();
    await handleActivate(activateBody({
        deviceId: 'injected',
        headers: { Authorization: 'Bearer good' }
    }), injected, {
        db,
        verifyIdToken: googleToken('real-uid', 'buyer@example.com'),
        enforceRateLimit: async () => {
            called += 1;
            return { allowed: false };
        }
    });
    assert.equal(called, 1);
    assert.equal(injected.statusCode, 429);
});

test('a verified email-password account can activate, and an unverified one cannot', async () => {
    const db = createMemoryDb();
    await seedCode(db, 'mail@example.com');
    db.docs.set('pro_codes/' + CODE, Object.assign({}, db.docs.get('pro_codes/' + CODE), { email: 'mail@example.com' }));
    const unverified = mockRes();
    await handleActivate({
        method: 'POST',
        headers: { Authorization: 'Bearer new' },
        body: { email: 'mail@example.com', code: CODE, deviceId: 'laptop' }
    }, unverified, {
        db,
        verifyIdToken: googleToken('mail-uid', 'mail@example.com', { provider: 'password', email_verified: false })
    });
    assert.equal(unverified.statusCode, 403);
    assert.equal(unverified.json.error, VERIFY_EMAIL_ERROR);

    const verified = mockRes();
    await handleActivate({
        method: 'POST',
        headers: { Authorization: 'Bearer mail' },
        body: { email: 'mail@example.com', code: CODE, deviceId: 'laptop' }
    }, verified, {
        db,
        verifyIdToken: googleToken('mail-uid', 'mail@example.com', { provider: 'password' })
    });
    assert.equal(verified.statusCode, 200, verified.body);
    assert.equal(db.docs.get('users/mail-uid').plan, 'omnimind_pro');
    assert.equal(db.docs.get('pro_codes/' + CODE).boundUid, 'mail-uid');
});

test('failed redemptions stop after five in an hour for that uid', async () => {
    const db = createMemoryDb();
    await seedCode(db);
    const now = 5_000;
    const auth = { verifyIdToken: googleToken('real-uid', 'buyer@example.com') };
    for (let i = 0; i < REDEEM_FAIL_MAX; i++) {
        const res = mockRes();
        await handleActivate({
            method: 'POST',
            headers: { 'x-real-ip': '203.0.113.40', Authorization: 'Bearer good' },
            body: { email: 'buyer@example.com', code: 'OMNI-NOPE-1111', deviceId: 'phone-' + i }
        }, res, Object.assign({ db, now }, auth));
        assert.equal(res.statusCode, 403, res.body);
    }
    const blocked = mockRes();
    await handleActivate({
        method: 'POST',
        headers: { 'x-real-ip': '203.0.113.40', Authorization: 'Bearer good' },
        body: { email: 'buyer@example.com', code: CODE, deviceId: 'phone-new' }
    }, blocked, Object.assign({ db, now }, auth));
    assert.equal(blocked.statusCode, 429);
    assert.equal(blocked.json.error, 'Too many tries. Wait an hour and try again.');
    assert.equal(db.docs.get('pro_codes/' + CODE).devices.length, 0);
    const later = mockRes();
    await handleActivate({
        method: 'POST',
        headers: { 'x-real-ip': '203.0.113.77', Authorization: 'Bearer good' },
        body: { email: 'buyer@example.com', code: CODE, deviceId: 'phone-later' }
    }, later, Object.assign({ db, now: now + 60 * 60 * 1000 }, auth));
    assert.equal(later.statusCode, 200, later.body);
});

test('clientIp prefers Vercel, then the real IP, then the first forwarded address', () => {
    const socket = { remoteAddress: '127.0.0.1' };
    assert.equal(clientIp({
        headers: {
            'x-vercel-forwarded-for': '203.0.113.9',
            'x-real-ip': '203.0.113.8',
            'x-forwarded-for': '198.51.100.1, 10.0.0.1'
        },
        socket
    }), '203.0.113.9');
    assert.equal(clientIp({
        headers: {
            'X-Real-IP': '203.0.113.8',
            'X-Forwarded-For': '198.51.100.1, 10.0.0.1'
        },
        socket
    }), '203.0.113.8');
    assert.equal(clientIp({ headers: { 'X-Forwarded-For': '203.0.113.8, 10.1.1.1' }, socket }), '203.0.113.8');
    assert.equal(clientIp({ headers: {}, socket }), '127.0.0.1');
});

test('verifyIdToken does not run without a service account', async () => {
    const previous = process.env.FIREBASE_SERVICE_ACCOUNT;
    delete process.env.FIREBASE_SERVICE_ACCOUNT;
    try {
        await assert.rejects(() => verifyIdToken('not-a-token'), (err) => err.status === 503);
    } finally {
        if (previous === undefined) delete process.env.FIREBASE_SERVICE_ACCOUNT;
        else process.env.FIREBASE_SERVICE_ACCOUNT = previous;
    }
});
