# OmniMind

Browser mind map. OmniMind Pro is a one-time purchase through PayPal Checkout. There is no subscription. The price and the PayPal button stay hidden on production. A Vercel preview (or `vercel dev`) turns `checkoutEnabled` on only when the server is using the PayPal sandbox API (`https://api-m.sandbox.paypal.com`). `VERCEL_ENV=production` keeps checkout off even if `OMNIMIND_CHECKOUT` is set. Outside Vercel, set `OMNIMIND_CHECKOUT=true` to opt in, and only while `PAYPAL_ENV` is not `live`.

`index.html` is the public landing page. `MINDMAP.html` is the editor, served at `/app`. Old `/?share=`, `/?map=`, and `/?id=` links redirect to `/app` with the same query string. `/privacy`, `/terms`, and `/refund` rewrite to the legal pages.

## Environment variables

Set these on Vercel (Production and Preview). Do not commit secrets.

| Variable | Purpose |
| --- | --- |
| `PAYPAL_CLIENT_ID` | PayPal REST app client id. Sandbox and live ids differ. |
| `PAYPAL_CLIENT_SECRET` | PayPal REST app secret. Server only. |
| `PAYPAL_WEBHOOK_ID` | Id of the webhook that listens for `PAYMENT.CAPTURE.COMPLETED`. |
| `PAYPAL_ENV` | `sandbox` or `live`. Defaults to `sandbox`. |
| `FIREBASE_SERVICE_ACCOUNT` | Firebase service account JSON, as a single string. |
| `RESEND_API_KEY` | Resend API key used to email the Pro code. |
| `GEMINI_API_KEY` | Google Gemini API key. Server only. Powers AI Brainstorm. Never put this in the page, a `NEXT_PUBLIC_` / `VITE_` variable, or logs. The AI buttons stay hidden until this is set. |
| `AI_FEATURES_ENABLED` | Optional. Set to `false` to hide AI even when `GEMINI_API_KEY` is set. When unset, AI is on only if the key is set. |

The page embeds the public sandbox client id so the PayPal button can load. That id is not a secret:

`AfLUWmx3V0glGmHJI9Lwq2vSeYMP4HWrdlrjnmx9UPtK7ssmgO8AldGDFOr5KrX17Usx8W_gyl9v6lT8`

`PAYPAL_CLIENT_ID` on the server should be the same sandbox id while `PAYPAL_ENV=sandbox`. Never put `PAYPAL_CLIENT_SECRET` in the repo, the HTML, or a `NEXT_PUBLIC_` / `VITE_` variable.

## PayPal sandbox

1. In the PayPal developer dashboard, open the sandbox app and copy the client id and secret into `PAYPAL_CLIENT_ID` and `PAYPAL_CLIENT_SECRET`.
2. Set `PAYPAL_ENV=sandbox`.
3. Add a webhook for `https://<your-domain>/api/paypal/webhook` subscribed to `PAYMENT.CAPTURE.COMPLETED`. Copy its webhook id into `PAYPAL_WEBHOOK_ID`.
4. Checkout calls `POST /api/paypal/create-order` and `POST /api/paypal/capture-order`. The server creates an order for `priceUsd` in `pro-config.js` and captures it. The browser cannot choose the amount. While `checkoutEnabled` is false, create-order refuses and the app says “OmniMind Pro, coming soon”. Production never turns checkout on.
5. The buyer has to be signed in with a verified email before PayPal buttons appear. Continue with Google, or use email and password (Sign in / Create account, plus Forgot password). Creating an account sends a verification email with no continue link. Until that email is verified, PayPal buttons stay hidden and Pro activation is refused. Anonymous guests stay blocked. Enable the Email/Password provider in the Firebase console before email sign-in will work. This repo does not change Firebase settings. `create-order` checks the Firebase ID token (`Authorization: Bearer`) and stores that uid in the PayPal `custom_id` (`omnimind_pro|uid=...`) along with the existing `omnimind_pro` marker. `capture-order` grants Pro to that uid. The response still includes a backup code.
6. `GET /api/pro-checkout.js` sets `OMNIMIND_PRO.checkoutEnabled`. It adds `OMNIMIND_PRO.paypalClientId` only when checkout is enabled, using `PAYPAL_CLIENT_ID`. The page prefers that id over the sandbox id baked into the HTML, so a preview cannot load the live PayPal script. Production leaves the client id out of the script because checkout stays off.
7. The webhook verifies the PayPal signature, then issues the same code for that capture id. Repeating the capture or the webhook does not mint a second code or send a second email. A capture that PayPal has already completed still returns success if linking the Google account fails. That response includes `activationPending: true`. The payment is not reported as failed.

## Firebase

1. Firebase project `omnimindmap` (or the project in the page config).
2. Download a service account JSON and set `FIREBASE_SERVICE_ACCOUNT` to the raw JSON string.
3. Deploy `firestore.rules` (`firebase deploy --only firestore:rules`). Clients cannot read or write `pro_codes`, `pro_captures`, `pro_audit`, `rate_limits`, or `ai_usage`. The Admin SDK bypasses those rules. Publish the rules after this change or AI counters and Pro audit rows are only protected by the default deny. This repo change does not deploy the rules.
4. `users/{uid}` can be read only by that user (`get`, never `list`). The owner may create and update the profile, but cannot set or change `plan`, `maxMaps`, `codeUsed`, or `proActivatedAt`. Those fields are written by the server.
5. `users/{uid}/maps/{mapId}` is fully readable and writable by the owner, with basic type and size checks. A map with no `shareSettings` is owner-only. Signed-in users (including anonymous guests) can `get` a map, but never `list` someone else's maps, when `shareSettings.accessLevel` is `view` or `edit`. `restricted` also requires `email_verified` and a lower-cased address in `shareSettings.invitedEmails`. Collaborators can update only `data`, `nodeCount`, and `updatedAt`, and only when access is `edit` or their verified email is in `shareSettings.editorEmails`. They cannot create, delete, or change `shareSettings`, `name`, or `userId`.

## AI Brainstorm

`GET /api/ai-generate` and `POST /api/ai-generate` are one Vercel function. `GET /api/ai-generate?status=1` needs no sign-in and returns `{ "enabled": true }` only when `GEMINI_API_KEY` is set and `AI_FEATURES_ENABLED` is not `false`. It does not read usage or return the key. The page hides the AI tab, the homepage AI Brainstorm card, and the Pro "AI maps" line until that check returns enabled. A signed-in `GET /api/ai-generate` (no `status=1`) still reports the daily quota. The browser sends the signed-in user's Firebase ID token for quota and generation. The Gemini key stays in `GEMINI_API_KEY` and is sent only from the server, as the `x-goog-api-key` header. The default model is `gemini-2.5-flash`. If that model is missing, the server tries `gemini-2.0-flash`, `gemini-1.5-flash-latest`, `gemini-1.5-flash`, `gemini-2.5-pro`, then `gemini-1.5-pro`.

Signed-out visitors and anonymous guests have to sign in with Google. Each successful reservation counts toward a calendar day in `Asia/Manila` (UTC+8, no daylight saving). Free accounts get 3 maps a day. Pro accounts get 30. Pro is the same check the app already uses on a user profile: `maxMaps` is a positive number, and `plan` is `omnimind_pro` or `maxMaps` is at least 50. The caps live in `pro-config.js` (`AI_MAP_LIMITS`). A request body cannot raise the cap.

Counters are `ai_usage/{uid}_{YYYY-MM-DD}` and are written only by the Admin SDK. A failed Gemini call returns the reserved count. If `GEMINI_API_KEY` is missing, the function responds with `503` and `{ "error": "AI not configured" }` and does not count the try. The prompt is sent to Google and is not stored in Firestore.

## Email

Resend sends from `OmniMind <support@omnimindmap.app>`. Verify the `omnimindmap.app` domain in Resend before live mail will deliver. If `RESEND_API_KEY` is missing, the code is still stored and the capture response includes it so a sandbox payment is not lost.

## Activate in the app

PayPal checkout grants Pro to the Google account that started checkout. The server writes `users/{uid}` with `plan: omnimind_pro`, `maxMaps: 50`, `codeUsed`, and `proActivatedAt`. The backup code is long (at least 128 bits from `crypto.randomBytes`), single-use for one account, and stored with `boundUid`. Another account that submits that code is rejected and told to contact support@omnimindmap.app. The owner can move Pro by hand. A leaked code by itself never grants Pro.

`POST /api/pro/activate` and `POST /api/paypal/recover-order` are the fallback. Both require a verified Google user. They allow the claim only when that Google email matches the PayPal payer email, or when the code is not bound yet and the email matches. If the code is already bound to a different uid, the response tells the person to contact support. The same device can activate again. A fourth distinct device is rejected. Five failed redemption attempts in an hour, per uid and per IP, return `429`. Those counters live in `rate_limits` and are not readable by clients.

Each successful claim also writes `pro_audit/{id}` with the uid, the code, the time, and the path (`capture`, `recover`, or `activate`). Clients cannot read or write that collection.

After Pro activates, the page refreshes the AI quota. Signing in with Google retries a PayPal order that was still pending in this browser. The browser stores a local verified flag and `isPro()` follows that flag. The client does not write the code to Firestore.

## Legal

Footer links:

- `/legal/terms.html`
- `/legal/privacy.html`
- `/legal/refund.html`
- `support@omnimindmap.app`

## Tests

```bash
npm test
```

`npm test` starts the Firestore emulator and runs every `*.test.js` file in `test/` and `tests/`. `firebase-admin` is a runtime dependency for the Vercel functions. PayPal tests inject an in-memory database and do not need a service account. Rules tests talk only to the emulator.
