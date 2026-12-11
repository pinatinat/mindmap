const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

function extractFunction(source, name) {
    const marker = 'function ' + name + '(';
    let start = source.indexOf(marker);
    assert.notEqual(start, -1, name);
    if (start >= 6 && source.slice(start - 6, start) === 'async ') start -= 6;
    const open = source.indexOf('{', start);
    let depth = 0;
    let quote = '';
    for (let i = open; i < source.length; i++) {
        const ch = source[i];
        if (quote) {
            if (ch === '\\') { i += 1; continue; }
            if (ch === quote) quote = '';
            continue;
        }
        if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
        if (ch === '{') depth++;
        else if (ch === '}') {
            depth--;
            if (depth === 0) return source.slice(start, i + 1);
        }
    }
    throw new Error('unterminated ' + name);
}

test('email and password sign-in sits next to Google without a continue URL', () => {
    assert.equal(html, fs.readFileSync(path.join(root, 'MINDMAP.html'), 'utf8'));
    assert.equal((html.match(/Continue with Google/g) || []).length >= 3, true);
    assert.match(html, /Forgot password\?/);
    assert.match(html, /I've verified/);
    assert.match(html, /id="paypal-pro-signin"/);
    assert.match(html, /id="account-signin-modal"/);
    assert.match(html, /id="private-map-sign-in"/);
    assert.match(html, /Create account/);
    assert.match(html, /Continue as Guest/);
    const verify = extractFunction(html, 'submitEmailAuth');
    const reset = extractFunction(html, 'sendEmailPasswordReset');
    assert.match(verify, /sendEmailVerification\(\)/);
    assert.doesNotMatch(verify, /continueUrl|actionCodeSettings/);
    assert.match(reset, /sendPasswordResetEmail\(email\)/);
    assert.doesNotMatch(reset, /continueUrl|actionCodeSettings/);
    const ready = extractFunction(html, 'proGoogleSignedIn');
    assert.match(ready, /emailVerified === true/);
    for (const id of ['private-auth-email', 'account-auth-email', 'cloud-auth-email', 'paypal-auth-email']) {
        assert.equal((html.match(new RegExp('id="' + id + '"', 'g')) || []).length, 1);
    }
    assert.match(html, /id="cloud-auth-email" name="email" type="email" autocomplete="username"/);
    assert.match(html, /id="paypal-auth-password" name="password" type="password" autocomplete="current-password"/);
    assert.match(html, /name="paypal_email"[^>]*autocomplete="off"/);
    assert.match(html, /name="recover_email"[^>]*autocomplete="off"/);
    assert.doesNotMatch(html.slice(html.indexOf('id="pro-activate-form"'), html.indexOf('id="pro-recover-form"')), /omni-auth-form/);
    const toggle = extractFunction(html, 'toggleEmailAuthMode');
    assert.match(toggle, /new-password/);
    assert.match(toggle, /current-password/);
    assert.match(verify, /Enter your email and password\./);
    const confirmed = extractFunction(html, 'confirmEmailVerified');
    assert.match(confirmed, /await user\.reload\(\)/);
    assert.match(confirmed, /await user\.getIdToken\(true\)/);
    const headers = extractFunction(html, 'getProAuthHeaders');
    assert.match(headers, /getIdToken\(true\)/);
    assert.match(html, /showPayPalOpenFailure\(checkoutError\)/);
    assert.match(html, /showPayPalOpenFailure\(err && err\.message\)/);
    assert.equal((html.match(/omni-auth-verify-email/g) || []).length >= 4, true);
    const showVerify = extractFunction(html, 'showEmailVerifyState');
    assert.match(showVerify, /omni-auth-verify-email/);
    const friendly = new Function(extractFunction(html, 'friendlyEmailAuthError') + '\nreturn friendlyEmailAuthError;')();
    assert.equal(friendly({ code: 'auth/wrong-password' }), 'Wrong password.');
    assert.equal(friendly({ code: 'auth/invalid-credential' }), 'Wrong password.');
    assert.equal(friendly({ code: 'auth/email-already-in-use' }), 'That email is already in use.');
    assert.equal(friendly({ code: 'auth/weak-password' }), 'Password is too weak. Use at least 6 characters.');
    assert.equal(friendly({ code: 'auth/operation-not-allowed' }), "Email sign-in isn't enabled yet.");
});
