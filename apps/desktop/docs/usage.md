# Usage and credits

Open **Settings → Usage and credits**. The page uses the signed-in user, server address and selected organization. Switching the user or organization clears the previous page data.

## Available features

| Page                       | Data                                                                                                      | Existing endpoint                      |
| -------------------------- | --------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| Overview                   | Current plan, benefits, period allowance, deducted and remaining credits, personal credits                | `GET /api/membership/me`               |
| Overview                   | Current and historical plan periods                                                                       | `GET /api/membership/me/periods`       |
| Overview / Usage analytics | 7/30-day usage totals and credit trends; top 5 conversations, Assistants and models by credits consumed   | `GET /api/membership/me/overview`      |
| Deduction details          | Records aggregated by hour, conversation, model and other dimensions, with pagination and model filtering | `GET /api/membership/me/usage-summary` |
| Deduction details          | Individual credit deductions and their sources within the selected group                                  | `GET /api/membership/me/usage`         |

This feature adds no database fields, event instrumentation or server-side statistics. Automatic top-ups, allowance resets, code review metrics, plugin invocation metrics and skill usage metrics are outside its scope. Existing message statistics endpoints serve administration or individual Assistants and are not exposed as account-wide personal statistics.

## Reporting rules

- The overview shows total Tokens alongside credits consumed. Trends, rankings and deduction records use credits, with no Token metric toggle. Existing statistics APIs remain unchanged.
- Credit balances, period records, summaries, rankings, daily values and individual deductions are rounded to whole numbers and formatted with thousands separators. Chart axes and tooltips also use whole numbers. Calculations and aggregation retain the original API precision; remaining percentages show up to two decimal places.
- Plan credits belong to the current organization. Personal credits are the account's shared balance within the current tenant and are displayed separately.
- Analytics and deduction queries are explicitly scoped to the current organization and user. The Electron host constructs the user identity and organization headers; the renderer cannot select another user or organization.
- Daily charts use the server's UTC date buckets, and the date range includes today. Membership periods and individual record timestamps use the local timezone.
- Credits consumed can differ from credits deducted, particularly when model usage has not been charged. Analytics follow the server's overview figures; deduction details show only existing ledger entries. Message counts are not inferred from `callCount`.
- Rankings show the top 5 entries returned in server order. They do not imply additional rankings or a complete model list. Model filtering accepts a full model name; selecting a ranking entry opens deduction records filtered by conversation, Assistant or model.
- Deduction details preserve every grouping dimension. For empty dimensions that the API cannot express, the host matches each page's results exactly and retains the original record cursor for pagination, preventing records from other groups from appearing.
- Unlimited allowances display “No allowance limit” without a progress indicator. Access denied, unavailable endpoints, signed-out sessions and empty results have distinct states. API errors are never presented as zero usage.

## Development and validation

```sh
corepack pnpm --filter @xpert-ai/desktop build
NODE_OPTIONS=--experimental-strip-types corepack pnpm --filter @xpert-ai/desktop test
node apps/desktop/scripts/preview-usage.mjs
```

On Node 22.17.1, the repository's tests that import TypeScript require `--experimental-strip-types`. The preview runs at `http://127.0.0.1:4396/tests/fixtures/usage-preview.html`. It uses isolated test data and production page components without accessing real accounts. Controls at the top select normal, empty, 403, 404, unlimited allowance, personal-credit-only and no-membership scenarios, as well as theme and density. The test entry point is excluded from production builds.

Read-only integration checks passed for membership, periods, overview and usage summaries. The authorized organization had no deduction records, so individual deductions and pagination with records were covered by fixture and host tests. No real charges were created for acceptance testing.

Charts load lazily with the usage page to keep them out of the application startup bundle. Production builds, the browser renderer and the native development app have been validated. No new installer was produced, and packaged native app acceptance has not been performed.

## Restarting the development process

Vite hot-reloads only the renderer. After changing `electron/usage.cjs`, `service.cjs` or `dispatch.cjs`, quit and restart the desktop development process. An outdated main process rejects newly added methods with `Unsupported operation.` (403). The page preserves the error identifier and explicitly asks for a restart instead of treating this as insufficient organization permissions. Shared Tabs use the `line` variant to prevent the default selected-card shadow from overlapping the underline style.

## Usage without deduction records

`me/overview` aggregates model usage and deduplicated deduction data. `me/usage-summary` and `me/usage` query only `usage` and `personal_usage` ledger entries. Credits consumed in analytics therefore do not necessarily imply deduction records for the current user and organization. When no records exist, the details page explains this distinction and offers actions to clear filters or open usage analytics. It hides empty detail selectors and inactive pagination.

The general model usage ledger endpoint requires the `MODEL_USAGE_MONITOR` administrative permission and is not used by this personal usage page. Server-side statistics, settlement and permissions remain unchanged.

## Compact overview

The overview brings together the plan, balances and recent usage. Historical periods are collapsed by default. It also calls the existing overview endpoint to show Tokens and credits consumed over the last 7 or 30 days, labeled separately from credits deducted in the current plan period. See the [English feature guide](../../../docs/en/guides/bosi-usage-and-credits.mdx) and the [Simplified Chinese feature guide](../../../docs/zh-Hans/guides/bosi-usage-and-credits.mdx).
