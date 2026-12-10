const { verifyIdToken } = require('./firebase');
const { normalizeEmail } = require('./pro-store');

const SIGN_IN_ERROR = 'Sign in to continue.';
const VERIFY_EMAIL_ERROR = 'Verify your email, then try again.';
const ALLOWED_SIGN_IN_PROVIDERS = { 'google.com': true, password: true };

function authorizationHeader(req) {
    const headers = (req && req.headers) || {};
    let header = '';
    Object.keys(headers).forEach((key) => {
        if (String(key).toLowerCase() === 'authorization') header = headers[key];
    });
    return String(header || '');
}

function authError(status, message) {
    const err = new Error(message);
    err.status = status;
    return err;
}

function signInProvider(decoded) {
    const firebase = decoded && decoded.firebase;
    if (firebase && firebase.sign_in_provider) return String(firebase.sign_in_provider);
    if (decoded && decoded.provider_id) return String(decoded.provider_id);
    return '';
}

/**
 * Verify a Firebase ID token from Authorization: Bearer.
 * Anonymous users and unverified emails are rejected.
 * Google and email/password are accepted once the email is verified.
 * The request body is never trusted for the uid.
 */
async function verifiedAccountUidFromRequest(req, deps = {}) {
    const match = /^Bearer\s+(\S+)/i.exec(authorizationHeader(req).trim());
    if (!match) throw authError(401, SIGN_IN_ERROR);
    const verify = deps.verifyIdToken || verifyIdToken;
    let decoded;
    try {
        decoded = await verify(match[1]);
    } catch (err) {
        if (err && err.status === 503) throw err;
        throw authError(401, SIGN_IN_ERROR);
    }
    if (!decoded) throw authError(401, SIGN_IN_ERROR);
    const provider = signInProvider(decoded);
    if (provider === 'anonymous') throw authError(401, SIGN_IN_ERROR);
    if (provider && !ALLOWED_SIGN_IN_PROVIDERS[provider]) throw authError(401, SIGN_IN_ERROR);
    if (decoded.email_verified !== true) throw authError(403, VERIFY_EMAIL_ERROR);
    const uid = String(decoded.uid || '').trim();
    if (!uid || uid.includes('/') || uid.length > 128) throw authError(401, SIGN_IN_ERROR);
    const email = normalizeEmail(decoded.email);
    if (!email || !email.includes('@')) throw authError(401, SIGN_IN_ERROR);
    return { uid, email, emailVerified: true, provider: provider || 'google.com' };
}

module.exports = {
    SIGN_IN_ERROR,
    VERIFY_EMAIL_ERROR,
    authorizationHeader,
    verifiedAccountUidFromRequest
};
