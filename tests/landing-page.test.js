const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const root = path.join(__dirname, '..');

function read(rel) {
    return fs.readFileSync(path.join(root, rel), 'utf8');
}

function walk(dir, acc = []) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === 'node_modules' || entry.name === '.git') continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full, acc);
        else acc.push(full);
    }
    return acc;
}

function extractFunction(source, name) {
    const marker = 'function ' + name + '(';
    let start = source.indexOf(marker);
    assert.notEqual(start, -1, name + ' is missing');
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

test('vercel.json serves the editor at /app and the legal pages at clean paths', () => {
    const config = JSON.parse(read('vercel.json'));
    const routes = {};
    config.rewrites.forEach((rule) => { routes[rule.source] = rule.destination; });
    assert.equal(routes['/app'], '/MINDMAP.html');
    assert.equal(routes['/privacy'], '/legal/privacy.html');
    assert.equal(routes['/terms'], '/legal/terms.html');
    assert.equal(routes['/refund'], '/legal/refund.html');
    assert.equal(Object.keys(routes).some((source) => source.startsWith('/api')), false);
});

test('the landing page keeps the public copy, links, and meta tags', () => {
    const html = read('index.html');
    const editor = read('MINDMAP.html');
    assert.notEqual(html, editor);
    assert.match(html, /Mind mapping without subscriptions/);
    assert.match(html, /Think visually\. Keep your maps forever\./);
    assert.match(html, /Fast infinite canvas, smart auto-layouts, live sharing, and clean exports—start free in your browser, no account needed\./);
    assert.match(html, /href="\/app">Start mapping free/);
    assert.match(html, /href="#pricing">Unlock Pro — \$9 one-time/);
    assert.match(html, /No sign-up required to try · Works on desktop &amp; mobile/);
    assert.match(html, /Effortless canvas/);
    assert.match(html, /Local-first \+ Cloud sync/);
    assert.match(html, /Clean exports/);
    assert.match(html, /Pay once own Pro/);
    assert.match(html, /\$9 across up to 3 devices with a backup code/);
    assert.match(html, /Unlimited local maps/);
    assert.match(html, /5 cloud maps with sign-in/);
    assert.match(html, /Share links \(view\/live edit\)/);
    assert.match(html, /4 starter templates &amp; 6 themes/);
    assert.match(html, /PNG\/JPEG\/SVG \(up to 3x\) &amp; JSON export/);
    assert.match(html, /href="\/app">Start for free/);
    assert.match(html, /Pay once/);
    assert.match(html, /Everything in Free/);
    assert.match(html, /50 cloud maps/);
    assert.match(html, /Sync &amp; backup code across up to 3 devices/);
    assert.match(html, /Collapse all, Expand all, Show up to level/);
    assert.match(html, /href="\/app\?upgrade=pro">Upgrade to Pro — \$9/);
    assert.match(html, /One-time payment via PayPal · Instant activation · Already Pro\? <a href="\/app\?upgrade=pro&amp;restore=1">Restore with backup code<\/a>/);
    assert.match(html, /Ready to map out your next idea\?/);
    assert.match(html, /© 2026 OmniMindMap/);
    assert.match(html, /href="\/privacy">Privacy/);
    assert.match(html, /href="\/terms">Terms/);
    assert.match(html, /href="\/refund">Refunds/);
    assert.match(html, /href="\/app">Open App/);
    assert.match(html, /Get Pro — \$9/);
    assert.match(html, /href="#features">Features/);
    assert.match(html, /href="#pricing">Pricing/);
    assert.match(html, /assets\/omnimind-map-logo\.svg/);
    assert.match(html, /<link rel="canonical" href="https:\/\/www\.omnimindmap\.app\/">/);
    assert.match(html, /property="og:title"/);
    assert.match(html, /property="og:description"/);
    assert.match(html, /property="og:image"/);
    assert.match(html, /name="twitter:card" content="summary_large_image"/);
    assert.match(html, /name="description"/);
    assert.match(html, /params\.has\('map'\) \|\| params\.has\('share'\) \|\| params\.has\('id'\)/);
    assert.match(html, /location\.replace\('\/app' \+ window\.location\.search \+ window\.location\.hash\)/);
    assert.match(html, /Click a branch to preview the canvas\./);
    assert.doesNotMatch(html, /auto-generate maps with AI/i);
    assert.doesNotMatch(html, /\bAI\b/);
    assert.doesNotMatch(html, /3 Cloud Slots/);
    assert.doesNotMatch(html, /sync your top 5 maps/);
    assert.doesNotMatch(html, /unlimited cloud/i);
    assert.doesNotMatch(html, /currency conversion|approx\.|about \$/i);
    assert.doesNotMatch(html, /data-ai-feature|AI Brainstorm|Gemini/);
    assert.match(read('robots.txt'), /Sitemap: https:\/\/www\.omnimindmap\.app\/sitemap\.xml/);
    const sitemap = read('sitemap.xml');
    for (const loc of [
        'https://www.omnimindmap.app/',
        'https://www.omnimindmap.app/app',
        'https://www.omnimindmap.app/privacy',
        'https://www.omnimindmap.app/terms',
        'https://www.omnimindmap.app/refund'
    ]) {
        assert.match(sitemap, new RegExp(loc.replace(/[.]/g, '\\.')));
    }
});

test('shared root links redirect to /app and other visits stay on the landing page', () => {
    const html = read('index.html');
    const start = html.indexOf('(function () {');
    const end = html.indexOf('})();', start);
    const redirect = new Function(html.slice(start + '(function () {'.length, end) + '\nreturn;');
    function visit(search, hash) {
        let landed = '';
        global.window = {
            location: {
                search: search,
                hash: hash || '',
                replace(url) { landed = url; }
            }
        };
        redirect();
        return landed;
    }
    assert.equal(visit('?share=owner:map', '#n'), '/app?share=owner:map#n');
    assert.equal(visit('?map=owner:map', ''), '/app?map=owner:map');
    assert.equal(visit('?id=owner:map', '#x'), '/app?id=owner:map#x');
    assert.equal(visit('', ''), '');
    assert.equal(visit('?upgrade=pro', ''), '');
});

test('the 5-map soft cap explains Pro and resumes the save after upgrade', () => {
    const html = read('MINDMAP.html');
    assert.match(html, /role="dialog"/);
    assert.match(html, /aria-modal="true"/);
    assert.match(html, /max-width:\s*440px/);
    assert.match(html, /Cloud maps: 5 \/ 5 used/);
    assert.match(html, /You've reached your 5 free cloud maps/);
    assert.match(html, /Your existing maps are safe and editable\. Upgrade once to save more maps to the cloud and sync across up to 3 devices—no monthly subscription\./);
    assert.match(html, /<li>50 cloud maps<\/li>/);
    assert.match(html, /Sync and restore across up to 3 devices with a backup code/);
    assert.match(html, /One-time \$9 payment — yours forever/);
    assert.match(html, /Upgrade to Pro — \$9 one-time/);
    assert.match(html, /Save locally instead/);
    assert.match(html, /Manage cloud maps/);
    assert.match(html, /Already upgraded\? Enter backup code/);
    assert.match(html, /4 of 5 cloud maps used · Upgrade \(\$9\)/);
    assert.match(html, /function consumeLandingUpgradeQuery\(/);
    assert.match(html, /openOmniMindProModal\('backup_code'\)/);
    assert.match(html, /openOmniMindProModal\('landing_upgrade'\)/);
    assert.match(html, /resumePendingCloudSave\(\)/);
    assert.match(html, /pendingCloudSave = \{ kind: 'active'/);
    assert.doesNotMatch(html, /3 Cloud Slots/);
    assert.doesNotMatch(html, /auto-generate maps with AI/i);
    assert.doesNotMatch(html, /unlimited cloud/i);

    const quotaModal = { hidden: true, classList: { add() { quotaModal.hidden = true; }, remove() { quotaModal.hidden = false; }, contains(name) { return name === 'hidden' ? quotaModal.hidden : false; } } };
    const pill = { textContent: '' };
    const subtitle = { textContent: '' };
    const button = { classList: { remove() {}, contains() { return false; } } };
    const label = { textContent: '' };
    const code = { value: '', focused: false, focus() { code.focused = true; } };
    const proModal = { classList: { remove() { proModal.hidden = false; }, add() { proModal.hidden = true; } }, hidden: true };
    const nodes = {
        'quota-exceeded-modal': quotaModal,
        'quota-modal-pill': pill,
        'quota-modal-subtitle': subtitle,
        'quota-upgrade-btn': button,
        'quota-upgrade-label': label,
        'omnimind-pro-modal': proModal,
        'pro-activate-code': code,
        'pro-activate-panel': { classList: { add() {}, remove() {} } },
        'pro-checkout-panel': { classList: { add() {}, remove() {} } },
        'pro-feature-list': { classList: { add() {}, remove() {} } },
        'pro-recover-panel': { classList: { add() {}, remove() {} } },
        'pro-modal-price': { classList: { add() {}, remove() {} } },
        'pro-modal-title': { textContent: '', classList: { add() {} } },
        'pro-modal-tagline': { textContent: '', classList: { add() {}, remove() {} } },
        'pro-modal-amount': { textContent: '' },
        'pro-modal-price-note': { textContent: '' },
        'home-footer-pro-line': { textContent: '' },
        'pro-activate-email': { value: '' },
        'pro-activate-status': { textContent: '' }
    };
    global.document = { getElementById(id) { return nodes[id] || null; } };
    global.OMNIMIND_PRO = { checkoutEnabled: true, priceUsd: '9.00', currency: 'USD' };
    global.formatOmniMindProPrice = () => '$9';
    global.isPro = () => false;
    global.isUserOmniMindPro = false;
    global.currentCloudUserQuota = 5;
    global.DEFAULT_MAX_CLOUD_MAPS = 5;
    global.pendingCloudSave = null;
    global.readLocalProActivation = () => null;
    global.currentCloudUser = null;
    global.renderPayPalButton = () => {};
    const opens = [];
    global.openOmniMindProModal = (source) => { opens.push(source); };
    const api = new Function(
        [
            extractFunction(html, 'syncQuotaUpgradeOffer'),
            extractFunction(html, 'openQuotaExceededModal'),
            extractFunction(html, 'closeQuotaExceededModal'),
            extractFunction(html, 'upgradeFromQuotaDialog'),
            extractFunction(html, 'restoreFromQuotaDialog'),
            extractFunction(html, 'resumePendingCloudSave')
        ].join('\n') + '\nreturn { openQuotaExceededModal, upgradeFromQuotaDialog, restoreFromQuotaDialog, resumePendingCloudSave, closeQuotaExceededModal };'
    )();
    api.openQuotaExceededModal(5, 5);
    assert.equal(quotaModal.hidden, false);
    assert.equal(pill.textContent, 'Cloud maps: 5 / 5 used');
    assert.equal(label.textContent, 'Upgrade to Pro — $9 one-time');
    api.upgradeFromQuotaDialog();
    assert.deepEqual(opens, ['quota_limit']);
    assert.equal(quotaModal.hidden, true);
    api.restoreFromQuotaDialog();
    assert.deepEqual(opens, ['quota_limit', 'backup_code']);

    let resumed = null;
    global.saveActiveMapToCloud = (targetMapId, forceNew) => { resumed = { targetMapId, forceNew }; };
    global.exportLocalMapToCloud = () => { resumed = 'export'; };
    global.pendingCloudSave = { kind: 'active', targetMapId: null, forceNew: true };
    global.isUserOmniMindPro = false;
    global.currentCloudUserQuota = 5;
    api.resumePendingCloudSave();
    assert.equal(resumed, null);
    global.isUserOmniMindPro = true;
    global.currentCloudUserQuota = 50;
    api.resumePendingCloudSave();
    assert.deepEqual(resumed, { targetMapId: null, forceNew: true });
    assert.equal(global.pendingCloudSave, null);
});

test('landing upgrade links open the Pro modal, and restore focuses the backup code', () => {
    const html = read('MINDMAP.html');
    const replaced = [];
    global.history = { replaceState(state, title, url) { replaced.push(url); } };
    global.window = { location: { search: '?upgrade=pro&restore=1&share=keep', hash: '#map', pathname: '/app' } };
    const opened = [];
    global.openOmniMindProModal = (source) => { opened.push(source); };
    const consume = new Function(extractFunction(html, 'consumeLandingUpgradeQuery') + '\nreturn consumeLandingUpgradeQuery;')();
    consume();
    assert.deepEqual(opened, ['backup_code']);
    assert.equal(replaced[0], '/app?share=keep#map');

    opened.length = 0;
    replaced.length = 0;
    global.window.location.search = '?upgrade=pro';
    global.window.location.hash = '';
    consume();
    assert.deepEqual(opened, ['landing_upgrade']);
    assert.equal(replaced[0], '/app');
});

test('library and share modal clicks reach delegated actions without closing the dialog', () => {
    const html = read('MINDMAP.html');
    const library = html.slice(html.indexOf('<div id="project-manager-modal"'), html.indexOf('<!-- CLOUD CONFIG MODAL -->'));
    const share = html.slice(html.indexOf('<div id="share-team-modal"'), html.indexOf('<!-- EXPORT IMAGE MODAL -->'));
    assert.match(library, /event\.target\s*===\s*event\.currentTarget/);
    assert.match(share, /event\.target\s*===\s*event\.currentTarget/);
    assert.doesNotMatch(library, /stopPropagation/);
    assert.doesNotMatch(share, /stopPropagation/);
    assert.match(html, /data-omni-action="delete-cloud-map"/);

    const dom = new JSDOM('<body>' + library + share + '</body>', { runScripts: 'outside-only' });
    const { document, window } = dom.window;
    const reached = [];
    let closed = '';
    window.toggleProjectManagerModal = () => { closed = 'library'; };
    window.closeShareModal = () => { closed = 'share'; };
    document.addEventListener('click', (event) => {
        const el = event.target.closest && event.target.closest('[data-omni-action]');
        if (el) reached.push(el.getAttribute('data-omni-action'));
    });
    const libraryInner = document.querySelector('#project-manager-modal > div');
    const deleteBtn = document.createElement('button');
    deleteBtn.setAttribute('data-omni-action', 'delete-cloud-map');
    libraryInner.appendChild(deleteBtn);
    deleteBtn.click();
    assert.deepEqual(reached, ['delete-cloud-map']);
    assert.equal(closed, '');
    const libraryModal = document.getElementById('project-manager-modal');
    global.toggleProjectManagerModal = window.toggleProjectManagerModal;
    const closeLibrary = new Function('event', libraryModal.getAttribute('onclick'));
    closeLibrary.call(libraryModal, { target: deleteBtn, currentTarget: libraryModal });
    assert.equal(closed, '');
    closeLibrary.call(libraryModal, { target: libraryModal, currentTarget: libraryModal });
    assert.equal(closed, 'library');

    const shareInner = document.querySelector('#share-team-modal > div');
    const inviteBtn = document.createElement('button');
    inviteBtn.setAttribute('data-omni-action', 'remove-invite');
    shareInner.appendChild(inviteBtn);
    inviteBtn.click();
    assert.deepEqual(reached, ['delete-cloud-map', 'remove-invite']);
});

test('restore opens the Already paid section, scrolls to it, and focuses the code', async () => {
    const html = read('MINDMAP.html');
    assert.match(extractFunction(html, 'openOmniMindProModal'), /pro-activate-panel/);
    assert.match(extractFunction(html, 'openOmniMindProModal'), /scrollIntoView\(\{ block: 'center' \}\)/);
    function element() {
        return { textContent: '', value: '', classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } } };
    }
    const scrolled = [];
    const activate = element();
    activate.scrollIntoView = (opts) => { scrolled.push(opts); };
    const code = element();
    let focused = false;
    code.focus = () => { focused = true; };
    const modal = element();
    const nodes = {
        'omnimind-pro-modal': modal,
        'pro-activate-panel': activate,
        'pro-activate-code': code,
        'pro-activate-email': element(),
        'pro-activate-status': element(),
        'pro-modal-title': element(),
        'pro-modal-tagline': element(),
        'pro-modal-price': element(),
        'pro-modal-amount': element(),
        'pro-modal-price-note': element(),
        'pro-checkout-panel': element(),
        'pro-feature-list': element(),
        'pro-recover-panel': element(),
        'home-footer-pro-line': element(),
        'quota-upgrade-btn': element(),
        'quota-upgrade-label': element()
    };
    global.document = { getElementById(id) { return nodes[id] || null; } };
    global.OMNIMIND_PRO = { checkoutEnabled: false, priceUsd: '9.00', currency: 'USD' };
    global.formatOmniMindProPrice = () => '$9';
    global.isPro = () => false;
    global.readLocalProActivation = () => null;
    global.currentCloudUser = null;
    global.renderPayPalButton = () => {};
    const open = new Function(
        [
            extractFunction(html, 'proCheckoutOpen'),
            extractFunction(html, 'syncQuotaUpgradeOffer'),
            extractFunction(html, 'applyProOfferCopy'),
            extractFunction(html, 'openOmniMindProModal')
        ].join('\n') + '\nreturn openOmniMindProModal;'
    )();
    open('backup_code');
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(scrolled, [{ block: 'center' }]);
    assert.equal(focused, true);
    assert.equal(activate.classList.contains('hidden'), false);
});

test('analytics is a static script and serverless functions stay at 7', () => {
    const snippet = '<script>window.va = window.va || function () { (window.vaq = window.vaq || []).push(arguments); };</script>';
    const src = '<script defer src="/_vercel/insights/script.js"></script>';
    for (const rel of ['index.html', 'MINDMAP.html']) {
        const html = read(rel);
        assert.match(html, new RegExp(snippet.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
        assert.match(html, new RegExp(src.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    }
    const apiFiles = walk(path.join(root, 'api')).filter((file) => file.endsWith('.js'));
    assert.equal(apiFiles.length, 7);
});

test('the hub home screen uses the landing page coral palette', () => {
    const html = read('MINDMAP.html');
    assert.match(html, /--omm-coral:\s*#FF7858/);
    assert.match(html, /--omm-coral-deep:\s*#e85d3d/);
    assert.match(html, /--omm-coral-ink:\s*#c2410c/);
    assert.match(html, /--omm-ink:\s*#1c1917/);
    assert.match(html, /--omm-paper:\s*#fffaf7/);
    assert.match(html, /--omm-line:\s*#e7e5e4/);
    assert.match(html, /#app-homepage-view[\s\S]*var\(--omm-coral\)/);
    assert.match(html, /class="hub-open /);
    assert.match(html, /classList\.toggle\('hub-open', shouldShow\)/);
});
