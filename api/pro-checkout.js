const { resolveCheckoutEnabled } = require('../pro-config');

function handleProCheckoutScript(req, res, deps = {}) {
    const env = deps.env || process.env;
    const enabled = resolveCheckoutEnabled(env) === true;
    const clientId = enabled && env.PAYPAL_CLIENT_ID ? String(env.PAYPAL_CLIENT_ID) : '';
    const clientLine = clientId ? 'OMNIMIND_PRO.paypalClientId=' + JSON.stringify(clientId) + ';' : '';
    const body = 'if(typeof OMNIMIND_PRO!=="undefined"){OMNIMIND_PRO.checkoutEnabled=' + (enabled ? 'true' : 'false') + ';' + clientLine + '}\n';
    res.statusCode = 200;
    if (typeof res.setHeader === 'function') {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
    }
    if (typeof res.end === 'function') res.end(body);
    else res.body = body;
}

module.exports = (req, res) => handleProCheckoutScript(req, res);
module.exports.handleProCheckoutScript = handleProCheckoutScript;
