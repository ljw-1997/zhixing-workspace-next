# Phase 11.2 — Authentication and project capacity parity

## Implemented in the Vue application

- Password reset requests use Supabase Auth `resetPasswordForEmail`.
- The redirect target is derived from Vite's configured `BASE_URL`, so GitHub Pages project subpaths are preserved.
- A `PASSWORD_RECOVERY` Auth event is tracked by the root sync coordinator and routes the user to Settings.
- The new password is set only after the browser confirms the recovery session through `auth.getUser()`; the UI validates a minimum of 8 characters and matching confirmation.
- The success response does not reveal whether an email address is registered.
- Project usage is requested through the authenticated `usage-monitor` Edge Function. The browser does not receive or store a service-role/secret key.
- Usage response fields are validated as non-negative safe integers before display. The Settings page refreshes every 60 seconds while mounted and signed in, and clears the timer on unmount/account change.

## Production deployment requirements

The connected Supabase project had **zero Edge Functions deployed** when this phase was inspected on 2026-12-11. The UI therefore reports the deployment requirement rather than silently displaying zero values.

Before the metrics can be used:

1. Run `supabase/sql/usage-monitor.sql` in the Supabase SQL Editor.
2. Deploy `supabase/functions/usage-monitor/` with JWT verification enabled.
3. Add the permitted Auth user UUID(s) to the Edge Function secret `USAGE_MONITOR_ALLOWED_USER_IDS`.
4. Invoke the function while signed in and verify that an unlisted user receives HTTP 403.

The allowlist must be configured in the Edge Function's server-side secrets. Do not put the UUID allowlist, service-role key, or secret key in browser code or the Git repository.

## Verification boundary

Unit tests validate the payload and source-level integration contract. A successful production metrics query still requires the deployment/configuration above and a real authenticated call.