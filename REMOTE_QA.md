# Remote workspace upgrade

## Scope

The `/admin` dashboard now has live agent status, search, online/favourite filters,
local favourites, recent launch history, and connection help. The device workspace
adds explicit session starts, desktop/terminal/files modes, fresh reconnects,
fullscreen, focus mode, remote-screen focus, a separate-tab fallback, elapsed
viewer time, offline handling, and confirmation before closing an active viewer.

## Verification

- Production build: passed with pre-existing chat image and hook warnings.
- Unit tests: 24 passed, including explicit server database cache bypass and real local WebSocket observer success,
  malformed-response, timeout, and early-close cases.
- Integration tests: 10 passed, including authentication, origin checks,
  malformed launch requests, audit metadata and session expiration.
- Existing chat browser suite: 4 passed, 1 credential-dependent admin test skipped.
- Dedicated remote browser suite: 5 passed; desktop (1440px) and mobile (390px), search,
  favourite persistence, online filter, explicit launch, mode confirmation,
  reconnect, teardown, failed requests, missing audit, offline state, expired
  authentication, reduced motion and overflow checks.
- Remote browser tests use a local synthetic account/catalog and a stub viewer;
  they never control real devices. Run `npx playwright test --config=playwright.remote.config.ts`.

## Live verification (2026-09-07)

- Vercel production at `chatroom.balajios.xyz`: authenticated overview returned
  the MeshCentral gateway ready, Desktop online, and Laptop unconfigured.
- Desktop, terminal and files launch endpoints returned the expected MeshCentral
  view modes and successfully recorded audit rows. No viewer was connected to a
  real computer during these API checks.
- A subsequent overview returned the new audit rows immediately. Server-side
  database reads explicitly bypass the shared fetch cache.
- Unauthenticated API access returned 401, cross-origin launch requests returned
  403, and the protected admin page redirected unauthenticated requests to login.
- Netlify production at `chatroom-nexus.netlify.app`: authenticated overview,
  current audit history, login page, unauthenticated API rejection and protected
  admin redirect checks also passed.
- Laptop setup and hands-on Windows desktop, terminal, clipboard, multi-monitor
  and file-transfer verification remain outstanding.

## Operational boundaries

- Agent status is read through MeshCentral's authenticated control WebSocket,
  cached for 20 seconds per server instance, refreshed by the visible dashboard
  every 30 seconds. Unknown status is never presented as offline or online.
- Status checks have a six-second timeout, validate TLS, send only the `nodes`
  command, and expose only registered devices to the admin browser.
- Rendering or prefetching a session page does not mint a token or log a launch.
  A same-origin authenticated POST does that only after an explicit click.
- Launch URLs remain in component memory. They are not stored in browser storage,
  analytics, or audit metadata. Responses disable caching and referrer forwarding.
- A loaded cross-origin iframe is not proof of a remote desktop connection.
  MeshCentral reports actual session state and provides Connect, quality,
  screen selection, clipboard, special-key and file-transfer controls.
- End session removes the embedded viewer. It does not power off the device,
  terminate remote processes, revoke the MeshCentral account, or close other tabs.
- Embedded viewers close at admin expiration and on lost browser connectivity.
  Sign-out in another tab is checked on focus/visibility change and every minute.
  Separate MeshCentral tabs have their own session lifetime.
- Environment-backed catalog entries store their catalog ID/label in audit
  metadata and a null database device foreign key. Missing audit storage is shown
  explicitly; it is never reported as a successful audit write.
- Live Windows control, special keys, multi-monitor selection, clipboard and
  transfers require an awake device and a manual verification in MeshCentral.

## Infrastructure

No new database migration or hosting environment variable is required. Existing
admin credentials, MeshCentral integration credentials and catalog settings are
reused. Encrypted/secret environment exports may be blank or masked; an export
is not evidence that production values are missing.

Protocol reference: [MeshCentral MeshCtrl](https://docs.meshcentral.com/meshctrl/)
and [integration guide](https://docs.meshcentral.com/meshcentral/).
