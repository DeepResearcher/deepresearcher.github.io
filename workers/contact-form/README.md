# Contact form and mail worker

One Cloudflare Worker (`narli-contact-form`) with two jobs.

## 1. Request forms: `POST /api/contact`

Runs on `https://www.narli-digital.de/api/contact` and the apex domain. The request buttons open a
form (`contact-form.js`, `contact-form.css`) that posts here. They are "Website anfragen" on
`/website-erstellen-lassen` and `/en/website-service`, and "Kontakt aufnehmen" and
"Projekt anfragen" on the homepage.

What it does:

- Accepts only `POST` with JSON from `https://www.narli-digital.de` or `https://narli-digital.de`.
- Quietly drops bots: the hidden `website` field is filled in, or the form was sent within 3 seconds.
- Allows 5 messages per minute per IP address.
- Checks name, e-mail address and message, and cuts every field to a maximum length.
- Sends a plain-text e-mail through Cloudflare Email Routing (`send_email` binding):
  - from `website@narli-digital.de` to the inbox in the `CONTACT_TO` secret;
  - with `Reply-To` set to the visitor, so answering the e-mail answers the visitor.
- Two kinds of request, each with its own subject and topics:
  - `website` ("Website-Anfrage"): from the website-service page;
  - `project` ("Projektanfrage"): from the homepage.
- Stores no form data and never logs personal data.

## 2. Incoming mail for `info@narli-digital.de`

To use this, set the info@ rule in Cloudflare → Email → Email Routing → Routing rules to
**Send to a Worker** → `narli-contact-form`.

- Every message is forwarded to `CONTACT_TO`, as a plain forwarding rule would do.
- If the inbox refuses the forward (Gmail rejects forwarded mail from senders without
  SPF/DKIM/DMARC with `550 5.7.1`), the worker does three things:
  1. It keeps the original for 90 days in Workers KV `narli-mail-undelivered`. The key looks like
     `msg:<time>:<hash>`; the metadata holds sender, subject and reason.
  2. It sends a notice "[Nicht zugestellt] <subject>" from `website@narli-digital.de`, with the
     original attached as `original.eml` when it is 2 MB or smaller. Answering the notice answers
     the original sender. There is at most one notice per sender and subject per day.
  3. If neither storing nor the notice works, it rejects the message so the sender gets a bounce.

To read a kept message, open Cloudflare → Storage & databases → Workers KV →
`narli-mail-undelivered` and view the key's value. It is the full original e-mail as text.

## Deploying

GitHub Actions (`.github/workflows/contact-form-worker.yml`) runs on pull requests and on `main`:

- **On pull requests:** runs the tests and a dry-run bundle.
- **On `main`:** creates the KV namespace if it is missing, deploys, and sets `CONTACT_TO`.

It needs three repository secrets:

- `CLOUDFLARE_API_TOKEN`, made from the "Edit Cloudflare Workers" template;
- `CLOUDFLARE_ACCOUNT_ID`;
- `CONTACT_TO`. It must be a verified destination address in Email Routing, otherwise Cloudflare
  refuses to send.

## Tests

```sh
node --test test/*.test.mjs
```

## Website-Studio (`/website-studio`, landing page `/website-entwurf`)

Works like v0: the visitor describes the business, the AI writes the page as HTML with Tailwind CSS
classes, the page appears in the preview while it is being written, and the visitor changes it in the
chat or by clicking an element ("Element auswählen") and describing only that part. Every answer is
a new version; the code is visible in the "Code" tab.

| Part | Where |
|---|---|
| Studio page (full screen, own page) | `/website-studio.html`, `/website-studio.mjs`, `/website-studio.css`; the offer request is a dialog there |
| Landing page | `/website-entwurf.html` (hero, steps, business package, FAQ) with "Studio öffnen"; `/website-entwurf.js` |
| Shared by page and frame | `/website-studio-core.mjs`: cleaning, extracting the HTML, replacing one element |
| Preview frame | `GET /studio-frame` (this Worker, `src/studio.js`): strict CSP, no inline scripts, Tailwind runs from `/assets/website-studio/tailwind-browser-4.3.5.js` (MIT, self-hosted), `/website-studio-frame.mjs` renders what the page sends by `postMessage` |
| AI | `POST /api/website-studio` with `{mode: "create", brief}`, `{mode: "edit", html, instruction}` or `{mode: "part", html, page, instruction}`; answers as a plain text stream |
| Saved designs | `POST /api/website-studio/save` keeps a design for the offer request (SupportDesk, table `designs`, 90 days) and returns `/studio-frame?d=<id>&k=<key>` |
| Example | `/assets/website-studio/example-bakery.html` (shown before the first own draft) |

**Model and limits.** `@cf/deepseek-ai/deepseek-v4.1-flash-1017` with `reasoning_effort: "none"`
($0.30 / $1.20 per million tokens, Workers Paid), `@cf/meta/llama-3.3-70b-instruct-fp8-fast` if it
fails (`STUDIO_MODEL` overrides the first). Every call passes two limits counted in the SupportDesk
Durable Object: 20 per hashed IP address and hour and `STUDIO_DAILY_LIMIT` (80) per day for everyone,
so about 1 cent per page (at most about 2.5) and below about 30 EUR a month if every day reached the
limit. `MAX_TOKENS` leaves room for the whole page: an answer that reaches it is cut off and discarded, the
step is returned, and the studio tries once more by itself. `STUDIO_AI_ENABLED = "false"` switches
it off; the studio then shows the example and the request form still works.

**Safety.** The page and the frame remove scripts, frames, event attributes and `javascript:` links
(`sanitizeBody`); the frame's CSP allows only our own scripts, inline styles and our own images, no
connections and no form posts. Facts the brief does not give (phone, address, opening hours, prices,
reviews) appear as placeholders in square brackets.

The `[[ratelimits]]` table is not used: wrangler 4.152 reports it as an unexpected field and creates no
binding (this also affects `LIMITER` of the request form).

### Free steps and payment (`src/studio-shop.js`, `src/studio-store.js`)

Each visitor's work is a **project** in the SupportDesk (table `projects`), found by the cookie
`nd_studio=<id>.<key>` (HttpOnly, Secure, SameSite=Lax, `Domain=narli-digital.de`, 180 days; set by the
first AI step). The browser keeps the versions and chat there (`PUT /api/website-studio/project`), so the
work survives the trip to Stripe; free projects are deleted 90 days after the last change.

| Rule | Value |
|---|---|
| Free AI steps per project (the first draft counts) | 3 (`FREE_PROMPTS`), then `402 locked` and the lock in the studio |
| Free AI steps per hashed IP address and day | 9 (`FREE_PER_IP_DAY`, `402 free_ip`) |
| AI steps after payment | 200 more (`PAID_PROMPTS`), not counted against `STUDIO_DAILY_LIMIT` |
| A failed AI call | gives its step back |
| Code tab | locked until payment (in the browser) |

Packages (gross, 19 % VAT included, price list `PLANS` / `SOCIAL_START`): **Selbst gestalten** 39,90 €
(studio unlocked, we publish what the customer sends with "Veröffentlichen lassen", 12 months hosting),
**Wir gestalten für Sie** 89,90 € (we finish the design and publish it), optional **Social Media Start**
49,90 € in the first month (20,00 € setup + 29,90 €), then 29,90 € a month (Stripe subscription). Domain
not included.

| Path | What |
|---|---|
| `GET /api/website-studio/project[?session_id=]` | the visitor's project (status, steps left, project link once paid) and the offer; with a Checkout session id it asks Stripe directly (before the webhook) |
| `PUT /api/website-studio/project` | saves versions, chat and brief (cleaned, at most 12 versions) |
| `POST /api/website-studio/project/claim` | `{token}` from the project link: opens a paid project on another device |
| `POST /api/website-studio/checkout` | `{plan, social, terms: true, start: true}` -> Stripe Checkout URL (hosted page, `metadata.app = "narli-studio"`, inclusive 19 % tax rate, invoice) |
| `POST /api/website-studio/stripe-webhook` | signed Stripe events: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `charge.refunded`, `customer.subscription.deleted`; events of other apps on the same Stripe account are ignored |
| `POST /api/website-studio/import` | "Schon eine Website?": `{url, allowed: true}` -> reads up to 5 public pages of the visitor's site (home, Impressum, Kontakt, Leistungen, Über uns; `src/studio-import.js`) and returns `{host, facts, found, brief}`. No AI step; 15 per IP and hour; public hosts only, every redirect checked again; no images or logos are taken over |
| `GET /api/website-studio/panel` | the customer panel `/kundenbereich` (signed in): the address's orders with status, handed-over version, changes since, the site (address, online since, hosting until; entered on the admin page) |
| `POST /api/website-studio/panel/billing` | `{id}` -> `{url}` of Stripe's customer portal (invoices, payment method, cancelling Social Media Start at the end of the month), with our own portal configuration (made once, kept as setting `stripe_portal_configuration`) |
| `POST /api/website-studio/handoff` | the customer's details after payment (name, e-mail, phone, company, domain, message, channels) |
| `POST /api/website-studio/cancel` | the forms `/kuendigen` ("Verträge hier kündigen", § 312k BGB) and `/widerrufen` ("Vertrag widerrufen", § 356a BGB): confirmation by e-mail to the customer, mail to the owner, a Social Media Start subscription with that e-mail ends at the end of the paid month |

New orders, details, cancellations and withdrawals are e-mailed to `CONTACT_TO`. The orders are listed
at `/admin/destek/studio` (same sign-in as the help chat inbox): status, customer details, the design
with "HTML indir". The same page counts how the studio is used (trials started in the last 24 hours, 7 and
30 days, AI steps, free steps used up, payments; a trial starts with the first AI step) and lists the
latest 50 free trials with the visitor's description and a link to the design. Unpaid trials are deleted
90 days after their last change, so the totals cover about that long. Refunds after a withdrawal are
made by hand in the Stripe dashboard.

**Accounts: password, Google or a link by e-mail (`src/studio-account.js`, `src/studio-session.js`).** The free steps
stay without sign-in. "Anmelden" in the studio offers "Mit Google anmelden", e-mail and password ("Anmelden" /
"Konto erstellen", at least 8 characters) and "Passwort vergessen? Anmelde-Link per E-Mail" (one-time link, 30
minutes, to `/website-studio#anmelden=<token>`, confirmed by a POST from the page so mail scanners do not use it
up). Every way ends in the same session cookie `nd_studio_konto` (HttpOnly, Secure, SameSite=Lax,
`Path=/api/website-studio`, 180 days); signing in saves the project of this browser under the address and opens the
project changed last. While signed in, new projects are saved under the address right away. "Meine Projekte" lists
them, opens one on this device and sets or changes the password; "Abmelden" ends the session and forgets the
project in this browser.

- **Passwords:** PBKDF2-SHA-256, 100,000 iterations, random salt (table `studio_users`). Hashing runs in the
  Durable Object, which has CPU time to spare (a Worker on the free plan has 10 ms).
- **Proven addresses:** a link or Google proves the address (`verified_at`). Only then are paid projects ordered
  with that address at Stripe shown. If someone made an account with that address and a password but never proved
  it, proving it removes that password and its sessions.
- **Google:** OAuth code flow, scope `openid email`, state and nonce in the cookie `nd_studio_google` (10 minutes);
  the ID token comes straight from Google's token endpoint, its audience, issuer, nonce, expiry and
  `email_verified` are checked. A known Google account (`sub`) keeps its address even if its Gmail address changes.
  Shown only when the secrets `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` exist. Set-up: Google Cloud Console →
  APIs & Services → OAuth consent screen (External, app name "NARLI DIGITAL Website-Studio", scopes `openid` and
  `email`, publish) → Credentials → OAuth client ID, type "Web application", authorised redirect URIs
  `https://www.narli-digital.de/api/website-studio/google/callback` and
  `https://narli-digital.de/api/website-studio/google/callback`; then both values as secrets of the Worker
  `narli-contact-form` in the Cloudflare dashboard.
- **Limits:** link e-mails 3 per address and hour, 6 per IP address and hour, 200 a day; password sign-ins 10 per
  address and 20 per IP address and hour; new accounts 10 per IP address and hour. The link e-mail goes to the
  visitor's address, so it needs Cloudflare Email Sending for narli-digital.de (see "E-mails" below); when
  Cloudflare refuses, the studio says so.
- **Storage:** links and sessions as SHA-256 hashes (`studio_logins`), project addresses in `studio_owners`
  (deleted with their free project), accounts in `studio_users`.

| Path | What it does |
|---|---|
| `POST /api/website-studio/register` | `{email, password}`: new account, signed in |
| `POST /api/website-studio/password-login` | `{email, password}`: signed in |
| `POST /api/website-studio/password` | `{password}`, signed in: sets or changes the password |
| `GET /api/website-studio/google` → `/google/callback` | Google sign-in, back to `/website-studio#konto=google` (or `#konto=fehler`) |
| `POST /api/website-studio/login` | `{email}`: sends the sign-in link |
| `POST /api/website-studio/login/confirm` | `{token}`: signs in, saves and opens the projects |
| `GET /api/website-studio/account` | `{account: {email, projects, hasPassword, google} \| null, methods: {google}}` (never the projects' keys) |
| `POST /api/website-studio/account/open` | `{id}`: opens one of the address's projects in this browser |
| `POST /api/website-studio/logout` | ends the session, deletes both cookies |

**Switching payment on.** The paywall is on only when both secrets exist (and `STUDIO_PAYWALL` is not
`"false"`); without them the studio works as before, with prices and the offer request but no lock.

1. Stripe dashboard (the Bildoria account): Developers -> Webhooks -> add endpoint
   `https://www.narli-digital.de/api/website-studio/stripe-webhook` with the four events above, copy its
   signing secret.
2. Cloudflare dashboard -> Workers -> `narli-contact-form` -> Settings -> Variables and Secrets: add
   `STRIPE_SECRET_KEY` (first `sk_test_…`) and `STRIPE_WEBHOOK_SECRET` (`whsec_…`) as **secrets**.
   Secrets set in the dashboard stay when GitHub Actions deploys again.
3. Stripe settings -> Customer emails: turn on receipts for successful payments.
4. Test with card 4242 4242 4242 4242 in test mode, then replace both secrets with the live ones (live key
   and the live endpoint's signing secret).

`STUDIO_PAYWALL = "false"` in `wrangler.toml` (a commit, deployed by GitHub Actions) switches the lock and
the payment off again without removing the secrets.

## 3. Help chat (Hilfe-Chat)

A chat bubble at the bottom right of every page (`support-chat.js`, `support-chat.css` in the site
root, German and English). The visitor writes, gives an e-mail address, and sees our answer in the
chat while on the site and by e-mail. Built like the Bildorai help chat.

| Part | Where |
|---|---|
| Bubble and chat panel | `/support-chat.js`, `/support-chat.css` (linked on every page) |
| Visitor API | `POST /api/support` (first message), `GET`/`POST /api/support/<id>` (key in `x-support-token`) |
| Owner's inbox | `https://www.narli-digital.de/admin/destek` (Turkish), API `/api/admin/support[/<id>]` |
| Storage | Durable Object `SupportDesk` (SQLite, EU jurisdiction), `src/support-desk.js` |
| Rules, e-mails, words | `src/support-core.js`, requests in `src/support-routes.js`, inbox page in `src/admin-page.js` |

- **The visitor's key.** Random, kept in the Durable Object and in the visitor's `localStorage`
  (`narli-support`). The answer e-mail links to `/#hilfe=<id>.<key>` (`/en/#hilfe=…` in English):
  after `#`, so the key never reaches a server log.
- **Live.** The open chat asks for the conversation every 4 s (only while the tab is visible), the
  closed bubble every 60 s and shows a red dot for a new answer. The inbox refreshes the list every
  15 s and the open conversation every 5 s.
- **Signing in to /admin/destek.** No password: "Giriş linkini gönder" e-mails a one-time link
  (15 minutes) to `CONTACT_TO`; opening it and pressing "Giriş yap" sets a session cookie for 30
  days (`__Host-nd_chat`, HttpOnly, SameSite=Strict). Links and sessions are stored only as SHA-256
  hashes. At most 5 link e-mails an hour.
- **Spam.** A hidden field, at least 2 s before the first message, per IP address and hour at most
  6 new conversations and 40 messages (counted in the Durable Object under a hash of the address),
  2,000 characters per message, 40 visitor messages per conversation, at most 30 e-mails an hour to
  the owner (the rest is still saved and listed).
- **Deletion.** Daily alarm in the Durable Object: conversations 180 days after the last message,
  expired links and sessions, old counters. The owner can delete a conversation at once.
- **Privacy policy.** `datenschutz.html`, "Hilfe-Chat" (`#hilfe-chat`) and section 5.

### E-mails

- **To the owner** (`CONTACT_TO`): every visitor message, Reply-To the visitor. Replying from Gmail
  reaches the visitor but does not appear in the chat; answering on `/admin/destek` does both.
- **To the visitor:** our answer (text and HTML, button back to the chat), from `CONTACT_FROM`,
  Reply-To `REPLY_TO` (info@). Cloudflare sends to any address only when the domain is onboarded
  for Email Sending and the account is on the Workers Paid plan; otherwise it only sends to
  verified destination addresses. When Cloudflare refuses, `/admin/destek` says so (with
  Cloudflare's reason) and offers the same e-mail ready in Gmail.

### Local test

`wrangler dev` needs a runtime that knows `cloudflare:email` (wrangler 4.169 or newer). Copy the
site (without `workers/`) to a folder and run, from this folder:

```sh
npx wrangler@4.169.1 dev --assets <site-copy> --port 8787 --var DEV_ORIGIN:http://localhost:8787 --var CONTACT_TO:owner@example.com
```
