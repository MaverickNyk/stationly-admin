# National Rail in the admin

Two pages, on branch `dev_national_rail_integration`. On staging-admin since
2026-12-27 (image `20261227-1747-44f13cb-dirty`); not in production. The
whole feature is explained in stationly-backend
`docs/national-rail/HANDOVER.md` (start there).

| Page | File | Backend call (through the `/api/admin/x/` proxy) |
|---|---|---|
| Flags | `app/(dash)/flags/`, `components/FlagsEditor.tsx` | `GET` and `PUT /admin/flags` (`FeatureFlagService`): on or off, a share of accounts, chosen accounts |
| National Rail banner | `app/(dash)/rail-banner/page.tsx` | `GET` and `PUT /admin/rail-banner` (`RailBannerService`): every `rail.banner.*` value, with where it comes from (default, env, live) |

- Edits are live: the backend listens to one Firestore document for each, so
  phones get the change on their next home config fetch, with no deploy.
- The backend validates each banner edit (`RailBannerService.editErrors`):
  unknown keys and bad values are refused, a start date must come before the
  end date, and every edit needs a reason (the audit trail).
- Analytics has a "Ready for National Rail" panel: devices seen in 30 days
  that are on the rail version floor, per platform (`components/Analytics.tsx`,
  for the 70% rollout step). The sidebar and command palette link the banner
  page.
- Use the admin key only through the app's own sign-in; never print it.
