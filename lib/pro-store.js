const crypto = require('crypto');

const MAX_DEVICES = 3;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const SUPPORT_MOVE_PRO = 'This Pro code is already linked to another Google account. Contact support@omnimindmap.app and we will move OmniMind Pro to this account.';

/**
 * Encode at least 128 bits from crypto.randomBytes. Five bits become one
 * unambiguous character. The final character pads the leftover bits.
 */
function generateProCode(bytes) {
    const buf = Buffer.from(bytes || crypto.randomBytes(16));
    let acc = 0;
    let accBits = 0;
    let body = '';
    for (let i = 0; i < buf.length; i++) {
        acc = (acc << 8) | buf[i];
        accBits += 8;
        while (accBits >= 5) {
            accBits -= 5;
            body += ALPHABET[(acc >> accBits) & 31];
            acc &= (1 << accBits) - 1;
        }
    }
    if (accBits > 0) body += ALPHABET[(acc << (5 - accBits)) & 31];
    const groups = [];
    for (let i = 0; i < body.length; i += 4) groups.push(body.slice(i, i + 4));
    return 'OMNI-' + groups.join('-');
}

function cleanUid(uid) {
    const value = typeof uid === 'string' ? uid.trim() : '';
    if (!value || value.includes('/') || value.length > 128) return '';
    return value;
}

function normalizeEmail(email) {
    return String(email || '').trim().toLowerCase();
}

function normalizeCode(code) {
    return String(code || '').trim().toUpperCase().replace(/\s+/g, '');
}

/**
 * Issue one Pro code per PayPal capture. A repeat call for the same capture
 * returns the original code and does not send another record.
 */
async function issueProCode(db, purchase, generate) {
    const makeCode = generate || generateProCode;
    const captureRef = db.collection('pro_captures').doc(purchase.captureId);
    return db.runTransaction(async (tx) => {
        const existing = await tx.get(captureRef);
        if (existing.exists) {
            const data = existing.data() || {};
            return { code: data.code, email: data.email, alreadyIssued: true };
        }
        let code = makeCode();
        for (let attempt = 0; attempt < 5; attempt++) {
            const taken = await tx.get(db.collection('pro_codes').doc(code));
            if (!taken.exists) break;
            code = makeCode();
        }
        const now = new Date().toISOString();
        tx.set(captureRef, {
            code,
            email: purchase.email,
            orderId: purchase.orderId || null,
            amount: purchase.value,
            currency: purchase.currency,
            createdAt: now
        });
        const codeRecord = {
            code,
            email: purchase.email,
            captureId: purchase.captureId,
            orderId: purchase.orderId || null,
            amount: purchase.value,
            currency: purchase.currency,
            devices: [],
            singleUse: true,
            createdAt: now
        };
        const boundUid = cleanUid(purchase.uid);
        if (boundUid) codeRecord.boundUid = boundUid;
        tx.set(db.collection('pro_codes').doc(code), codeRecord);
        return { code, email: purchase.email, alreadyIssued: false };
    });
}

async function activateProCode(db, input = {}) {
    const cleanEmail = normalizeEmail(input.email);
    const cleanCode = normalizeCode(input.code);
    const cleanDevice = String(input.deviceId || '').trim();
    const allowEmptyDevice = input.allowEmptyDevice === true;
    const accountUid = cleanUid(input.boundUid || input.uid);
    const pathName = String(input.path || 'activate').slice(0, 40);
    if (!cleanEmail || !cleanEmail.includes('@') || !cleanCode || (!cleanDevice && !allowEmptyDevice)) {
        return { ok: false, status: 400, error: 'Email, code, and device id are required' };
    }
    const ref = db.collection('pro_codes').doc(cleanCode);
    const userRef = accountUid ? db.collection('users').doc(accountUid) : null;
    const auditRef = db.collection('pro_audit').doc(crypto.randomBytes(16).toString('hex'));
    return db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (userRef) await tx.get(userRef);
        if (!snap.exists) return { ok: false, status: 403, error: "That code and email don't match. Check both and try again." };
        const data = snap.data() || {};
        if (normalizeEmail(data.email) !== cleanEmail) {
            return { ok: false, status: 403, error: "That code and email don't match. Check both and try again." };
        }
        const existingBound = cleanUid(data.boundUid);
        if (existingBound && existingBound !== accountUid) {
            return { ok: false, status: 403, error: SUPPORT_MOVE_PRO, boundConflict: true };
        }
        const devices = Array.isArray(data.devices) ? data.devices.slice() : [];
        const already = cleanDevice ? devices.some((device) => device && device.id === cleanDevice) : false;
        if (cleanDevice && !already && devices.length >= MAX_DEVICES) {
            return { ok: false, status: 409, error: 'This code is already active on 3 devices' };
        }
        const codeUpdate = {};
        if (cleanDevice && !already) {
            devices.push({ id: cleanDevice, activatedAt: new Date().toISOString() });
            codeUpdate.devices = devices;
        }
        if (accountUid && !existingBound) codeUpdate.boundUid = accountUid;
        if (Object.keys(codeUpdate).length) tx.update(ref, codeUpdate);
        const now = new Date().toISOString();
        if (userRef) {
            tx.set(userRef, {
                plan: 'omnimind_pro',
                maxMaps: 50,
                codeUsed: cleanCode,
                proActivatedAt: now
            }, { merge: true });
        }
        if (accountUid) {
            tx.set(auditRef, {
                uid: accountUid,
                code: cleanCode,
                at: now,
                path: pathName
            });
        }
        return {
            ok: true,
            status: 200,
            email: cleanEmail,
            code: cleanCode,
            already: already || (!cleanDevice && !!existingBound),
            boundUid: accountUid || existingBound || ''
        };
    });
}

module.exports = {
    MAX_DEVICES,
    SUPPORT_MOVE_PRO,
    generateProCode,
    normalizeEmail,
    normalizeCode,
    cleanUid,
    issueProCode,
    activateProCode
};
