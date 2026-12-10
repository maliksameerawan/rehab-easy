# Fix-shell memo — F2 (auth + shell fixes), 2026-12-07 ~23:00 PKT

Read-only review of `public/app.js`, `public/index.html`, `public/styles.css`
plus the auth.js fixes made in this pass. Nothing in this memo was applied
to those three files except where §1 says the shell agent's app.js was
edited (app.js was handed to F2 after the shell agent finished).

Scope reminder: F2 owns `public/auth.js` + this memo. C-01 (OTP lock bug)
and the pruning `ORDER BY` tie are BACKEND (`src/index.js`) — F1's work,
not touched here. Live existing app never touched. No secrets anywhere.

## 1. Fixed in this pass (do not redo)

- **app.js lock screen — wrong `unlockwithpin` shape (was: always 401).**
  It sent `{pin, phone}` relying on `RE.api`-injected `body.token` /
  `Authorization` header. The backend (`src/index.js`) reads ONLY
  `b.oldToken` + `b.pin` for this action, so the call always failed with
  "Your session has ended". Fixed by deleting the shell's duplicate lock
  screen entirely (see §1b) — the live lock is now auth.js's, which sends
  exactly `{pin, oldToken}` and saves the fresh token.
- **T3 #30 — duplicate welcome/lock screens.** `app.js` and `auth.js`
  both defined `RE.screens.welcome` / `RE.screens.lock`; auth.js won by
  load order and the shell copy was dead, broken wiring (it checked
  `RE.screens.forgot`, which never exists — the screen is `forgotPin` —
  and would have called `RE.go("forgot")`). Fixed: the shell definitions
  are removed. `RE.ensureAuthFallbackScreens()` (app.js, called at the
  start of `RE.boot()`) now registers MINIMAL welcome/lock fallbacks
  ONLY if auth.js failed to load — exactly one definition ever exists.
  The fallback lock uses the correct `{pin, oldToken: RE.state.token}`
  shape and adopts the fresh token via `RE.setSession` (same pattern as
  settings.js Change-PIN step 1, fixed by F3). Verified by integration
  test: CASE A (auth.js present) 4/4, CASE B (shell alone) 14/14.
- **T3 #27 — Roman Urdu code mismatch.** `auth.js:29` used `'ur-rom'`;
  `i18n.js` (`RE.I18N` key, `RE.LANGUAGES` code), `app.js` `setLang`
  and `settings.js` all use `'roman'`. `RE.setLang` fell back to `'en'`
  for the unknown code, so Roman Urdu picked in the auth popup silently
  became English. Fixed: auth.js now uses `'roman'`. Grep confirms no
  `'ur-rom'` remains anywhere in `public/`.
- **auth.js `api()` swallowed server errors.** `RE.api` THROWS on
  `{ok:false}` (shell contract); the old `.catch` converted every throw
  to generic "Network error", hiding the tries-left / lock / not-added
  messages. Fixed: the catch now preserves `err.data.error`,
  `errorCode`, `locked`, `status`. This is what makes the lock screen's
  "PIN incorrect. 2 tries left…" message actually reach the PIN field.
- **auth.js lock success kept the EXPIRED token.** It did
  `setState({token: oldToken})` after unlock, so every later call would
  401 (the server deletes the old session row). Fixed: `saveSession(r.token,
  r.user)` + `goHome(r.user)`.
- **auth.js `saveSession` never wrote the shell session store.** It
  wrote only `re_token`/`re_user`/`re_token_expires_at`; the shell boots
  from `rehab-easy-session`, so a reload after login could drop the
  session (and the PIN-only lock screen with it) before any API call
  persisted it. Fixed: `saveSession` now also calls `RE.saveSession()`.
- **auth.js OTP focus + greeting.** `mountOtp` now focuses the first OTP
  box when constructed with `sent` (previously only `setSent()` did);
  login toast changed from "Welcome back, …" to "Salam, …".
- **Stale comments corrected in app.js:** "30-day sliding" server
  session → 1-hour sliding (two places: `RE.state.token` comment,
  `checkSessionExpiry` comment); SCREEN CONTRACT `unlockwithpin` line
  corrected to `{pin, oldToken}`.

Re-tests: `node --check` app.js + auth.js OK; stub smoke test
`/tmp/qa-auth-smoke.js` 30/30 (screens register, OTP focus, exact
`unlockwithpin` shape, fresh-token save + shell sync, tries-left error
verbatim, OTP-instead link, forbidden strings); integration test
`/tmp/qa-app-integration.js` CASE A 4/4, CASE B 14/14. No browser test,
nothing deployed.

## 2. Remaining integration issues (for a later pass — exact fix given)

### 2.1 HIGH — doctor.js `confirmDlg` calls `RE.showDialog` with the wrong shape
- Where: `public/doctor.js:104-110` (`confirmDlg`).
- Problem: it calls `RE.showDialog({title, message, okLabel, cancelLabel})`.
  The shell contract (`app.js` `RE.showDialog`) is
  `{title, body, actions: [{label, value, kind}]}` and resolves with the
  clicked action's value (or `null` on backdrop/Esc). The shell ignores
  `message`/`okLabel`/`cancelLabel`, so the dialog shows the title only,
  no message body, and a single default "OK" button — the user can never
  Cancel, and `!!value` is always `true`. Every delete confirm routed
  through the shell dialog is un-cancellable.
- Fix (in doctor.js, not app.js): call
  `RE.showDialog({title, body: esc(message), actions: [
  {label: okLabel || "Delete", value: true, kind: "danger"},
  {label: "Cancel", value: false, kind: "ghost"}]})`
  and keep the existing `.then(v => !!v)` mapping (Cancel → `false`).
  `admin.js:130-136` uses `RE.showDialog` too — check it passes
  `{title, body, actions}` as well before assuming it is correct.

### 2.2 MEDIUM — auth.js language popup never applies the language live
- Where: `public/auth.js` `showLanguagePopup` (stores the code in
  `localStorage` + `setState` only; never calls `RE.setLang`).
- Problem: picking a language on the welcome screen does nothing visible
  until the next boot/navigation; `RE.setLang` is the function that sets
  `documentElement.lang`/`dir`, persists, and re-renders the current
  screen. (After the #27 fix the stored code is at least valid now, so
  the next boot applies it — this is only the live-apply gap.)
- Fix (in auth.js): in the popup's pick handler, after storing the code,
  call `RE().setLang` when it exists:
  `try { if (typeof RE().setLang === "function") RE().setLang(code); } catch (e) {}`
  Note `setLang` re-renders the current screen via `RE.go`, which is
  safe on welcome; verify it does not lose in-progress signup/login
  form state if the popup is ever opened from those screens (currently
  it is only opened from welcome).

### 2.3 LOW — `AUTH_SCREENS` lists names that never resolve
- Where: `public/app.js:26`, used at `:316` in `RE.renderNav`.
- Problem: the list is `["welcome","login","signup","otp","lock","forgot",
  "resetpin"]`, but after `RE.resolveScreen` the real screen names are
  `forgotPin` (alias `forgot` → `forgotPin`), and there is no `otp` or
  `resetpin` screen at all (OTP is inline inside login/signup/forgotPin).
  On the forgot-PIN screen `isAuth` therefore depends only on
  `!RE.state.token || RE.state.locked`; if a token ever exists there,
  the bottom nav would show on an auth screen.
- Fix (in app.js): change the list to
  `["welcome", "login", "signup", "lock", "forgotPin"]`
  (keep `"forgot"` as well if anything routes by the alias before
  resolving — `RE.go` resolves aliases first, so the resolved name is
  what `RE.state.screen` holds; `"forgot"` in the list is harmless but
  dead).

### 2.4 LOW — no `.dialog-body` rule in styles.css
- Where: `public/styles.css` (dialog rules at ~`:273-305`).
- Problem: `RE.showDialog` creates `<div class="dialog-body">`, but
  styles.css has rules for `.dialog`, `.dialog h2`, `.dialog
  .dialog-actions`, `.dialog .btn-*` — and no `.dialog-body` rule. The
  body content still renders (unstyled block), so this is cosmetic.
- Fix (in styles.css): add e.g.
  `.dialog .dialog-body { color: var(--card-text); margin-top: 8px; }`
  (match the surrounding dialog token usage; check the file's variable
  names first — it uses `var(--card-text)` for `.dialog h2`).

## 3. Verified OK in this review (no action)

- **Load order** (`public/index.html:23-29`): i18n → app → auth →
  doctor → admin → patient → settings. Correct: `RE.t` exists before
  the shell, the shell exists before modules register, boot is deferred
  to `DOMContentLoaded`.
- **Roots present** (`public/index.html`): `#app-frame`, `#app`, `#nav`,
  `#dialog-root`, `#toast-root` — all present.
- **Shell classes used by app.js/auth.js exist in styles.css:**
  `.screen-auth`, `.btn-primary`, `.btn-ghost`, `.link-btn`,
  `.field-error`, `.logo-badge`, `.pin-dot`, `.pin-row`, `.toast`,
  `.dialog-backdrop`, `.no-nav`, `.wide`, `.brand-name`, `.muted`,
  `.center`, `.card` — all present (only `.dialog-body` missing, §2.4).
- **`RE.api` throw-vs-resolve contract:** shell `RE.api` THROWS on
  `{ok:false}` with `err.message` = server text verbatim, `err.status`,
  `err.data` = full body. auth.js normalizes throws back to
  `{ok:false, ...}` (§1). settings.js (`:87-91`) and doctor.js (`:29`)
  pass throws through and their callers use try/catch or `.catch`
  (spot-checked doctor.js `:283`, `:316`). Rule for future callers:
  always try/catch `RE.api` (or use auth.js's wrapper) — never assume a
  resolved `{ok:false}`.
- **`RE.setLang`** (`app.js:214`): sets `documentElement.lang`
  (`roman` → `ur`), `dir` from `RE.RTL_LANGS` (`roman` correctly LTR),
  persists to `RE.LANG_KEY`, syncs to server when signed in, re-renders
  the current screen. `RE.setTheme` analogous. `applyAccountPrefs`
  duplicates the dir/lang logic inline — works, just duplicated.
- **`RE.showDialog` contract itself** (`app.js`): correct —
  `{title, body, actions}` → `Promise<value | null>`, Esc/backdrop →
  `null`, first button focused. Only its CALLERS are wrong (§2.1).
- **settings.js Change-PIN step 1** (`:391`): already fixed by F3 to
  `{pin, oldToken: (RE.state && RE.state.token) || ""}` and adopts the
  fresh token — verified, no action.
- **DESIGN.md §5 vs implementation (doc fix needed, not code):**
  DESIGN.md still documents `unlockwithpin` as `{phone, pin, oldToken}`;
  the implementation ignores `phone`. Code everywhere now sends only
  what the backend reads; the doc line should be updated to
  `{pin, oldToken}` by whoever owns DESIGN.md (pack agent / F1).
- **No payments/appointments calls** in auth.js or app.js (grep);
  1-hour session + PIN-only rules intact; greeting "Salam" everywhere
  in the touched files.

## 4. Not verified here (needs a browser/device check, not claimed)

- Nothing in this pass was browser-tested or deployed. The 1-hour
  lock → PIN-only unlock → fresh session flow is verified only in node
  stubs (including the backend's real `unlockwithpin` logic as read in
  `src/index.js`). Zack still needs to prove it on his phone: log in,
  wait 1 hour (or reload after expiry), enter PIN only, land back home.
- The fallback welcome/lock screens (CASE B) are last-resort code for
  "auth.js failed to load" — they render only in that failure case.
