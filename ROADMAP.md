# Roadmap

Ideas and bugs found while building CostWatcher. The phased build plan is in [docs/PLAN.md](docs/PLAN.md).

## Ideas

- **Dependency view.** A graph of which service used which (Lambda -> DynamoDB -> KMS) with cost on the edges. Deferred past v1.
- **Multiple accounts.** AWS Organizations-wide CUR with an account filter in the dashboard.
- **Cost Explorer backfill.** A one-off pull of up to 13 months of history (about a dozen calls, roughly $0.10), since the export has no data before it is created.
- **Per-project budgets.** Alert when one tagged project passes its own limit, not just the account.
- **Custom domain.** Optional later; the CloudFront URL is fine for personal use.

- **Unit costs.** Cost per 1,000 Lambda invocations or per GB stored needs usage quantities; add `line_item_usage_amount` to the export columns and the ingest query first.
- **Waste finder.** Idle NAT gateways, unattached EBS volumes, old snapshots and log groups without retention need a resource inventory (EC2, CloudWatch Logs APIs or AWS Config), which the export alone can't give.
- **Per-resource detail.** The treemap needs cost per resource, which the daily item doesn't hold yet; it would need its own items to stay under the 400 KB item limit.
- **Anomaly feedback.** A "not a spike" button on an alert that stores the dismissal and tunes thresholds per service.
- **Savings tracker.** Record a service's monthly cost before and after a change (say, removing a NAT gateway) and show what it saved.
- **Month-over-month compare.** The same service across two months side by side, biggest movers first.
- **Cost of CostWatcher itself.** The card the Breakdown mockup wanted; needs the stack's spend to be separable by the `project` tag.
- **Pace-to-budget line.** A daily chart line for the budget pace, so a projected overrun shows before the forecast alert fires.
- **Tag hygiene report.** Services with untagged spend, ranked by dollars.
- **Tag Bedrock spend.** On-demand Claude calls through the `us.anthropic.*` system profiles can't carry a `project` tag, so their cost shows as untagged (about $5.40 in November 2026, nearly all NFL Sonnet 4.6 before it moved to the direct Anthropic API on 2026-11-17). If the NFL Bedrock fallback ever fires regularly, front it with a `project`-tagged application inference profile (a template change in the NFL repo plus IAM for the profile ARN). Haiku 4.5 calls (about $0.46, 2026-11-02 to 11-06 and 11-19) don't come from NFL; Stocks and Grocery both reference Haiku, so check them first.
- [x] **Waste page in the dashboard** (done): the Waste tab shows the latest weekly scan (check tiles, findings by region, new since last week); `GET /waste` no longer sends the scan's internal first-seen bookkeeping.
- **Waste scan limits.** The untagged check uses the Resource Groups Tagging API, which lists only resources that have or once had a tag, so a never-tagged resource of some services is invisible to it. Idle load balancers cover application and network balancers only (no Classic ELBs) and use `ProcessedBytes` alone. The stored item keeps the top 300 findings (largest estimate first) and the first-seen dates of up to 2,000; beyond that a finding is re-emailed. Prices are us-east list prices.
- **Log group retention for CDK helper Lambdas.** The `Custom::CDKBucketDeployment` and S3 auto-delete helper Lambdas create log groups with no retention. Set to 14 days by hand on 2026-11-20 (all 34 us-east-2 groups); a retention aspect in each stack would keep recreated groups from reverting.
- **Stale home-screen app** (fix merged; confirm with `aws s3api head-object` on `index.html` that it shows `no-cache`, since `s3 sync` may skip unchanged files): files were uploaded with no `Cache-Control`, so the iPhone home-screen app kept an old `index.html` (and bundle) after a release; the Waste tab was missing until the icon was re-added. Every site file now uploads as `no-cache`. Hashed assets revalidate too (a 304 each launch); split them out with a long max-age if that ever matters.
- **Push or Slack alerts.** SNS to a phone push or webhook, not just email.
- **CSV export.** A download button on the Breakdown and Spikes pages.
- [x] **Data freshness badge** (done): export delivery time, last ingest and a partial-day note.
- **Month-to-date from Cost Explorer.** The export refreshes up to three times a day at times AWS picks, so the dashboard can trail the billing console (3.06 against 3.14 on 2026-10-26). One `ce:GetCostAndUsage` call a day for the month-to-date total only would close the gap for about $0.30 a month; one per 3-hour run costs about $2.40 a month, more than the rest of the pipeline. Keep the export for breakdowns (Cost Explorer lacks line-item detail), and note that the headline would then differ from the sum of the services between refreshes. A cheaper first step is labelling the dashboard with the export's delivery time (see the freshness badge).

## Bugs and risks

- **Dependabot auto-merge needs a secret.** `.github/workflows/dependabot-auto-merge.yml` uses a PAT in `AUTO_MERGE_TOKEN` (set as both an Actions and a Dependabot secret); it does nothing useful until the secret exists.  Dependabot ignores major bumps in every ecosystem, so those stay manual.
- **No throttles alarm on the API Lambda.** Dropped to cut alarm count; throttles don't count as `Errors`, so a throttled API stays silent. Bring `ApiThrottles` back if reserved concurrency is ever added.
- **Alert thresholds are constants.** Spike (2x the 7-day average and over $0.50), service rise (1.5x and over $1) and the new-service rule live in `backend/ingest/analysis.py`; tune them after a few weeks of real data. Every rule stays silent until 7 days of history exist.
- **A "new service" alert fires once per service, ever.** Its marker item is never cleared, so a service that goes quiet and returns won't alert again.
- **Alerts use the latest day, which may be partial.** Each is sent once per date with that day's figure at 08:30 UTC; later revisions aren't reported. A crash between writing the marker and publishing loses that alert, and one failed publish skips the rest of that run's alerts.
- **Alert baselines count days, not calendar days.** The 7-day window is the last 7 entries in hand, so gaps in the export (or in last month's stored days) stretch it, and a quiet service can look "new" again.
- **Alert markers are never deleted.** One tiny `ALERT#<month>` item per alert sent; negligible, but they accumulate.
- **The budget alert duplicates AWS Budgets.** Both warn when the month is forecast to pass the limit; CostWatcher's version also names the range.

- **Cost data is global, not per user.** Any signed-in user reads all of it; safe only while sign-up stays closed.
- **`GET /costs/{month}` is unbounded.** It returns every item under the month's key; paginate or summarize if per-resource items share it.
- **The dashboard is untested against real data.** It was built from the approved mockups and unit-tested on the data model only; no browser check ran with real billing data (none had arrived). Look at all three pages once the first ingest has run.
- **The Breakdown page differs from the mockup.** The treemap and "which resource drove each service" table need per-resource data the daily item doesn't hold, so Breakdown shows ranked bars by project, service and usage type. The mockup's "CostWatcher's own cost" card is replaced by an average-day card until that cost can be told apart.
- **The dashboard forecast trusts the newest month.** If ingest stalls across a month boundary, "Month to date" shows the last month with data under its own dates, and missing days within a month are averaged over the days present.
- **Home-screen app sign-in is untested on a phone.** The dashboard installs from Safari's Share > Add to Home Screen. Sign-in leaves the app for the Cognito page and returns; check that it comes back inside the app and that the passkey prompt works there. If it doesn't, a native app is the fallback.
- **Tokens live in localStorage.** Refresh tokens last 21 days (Cognito does not extend them with use), so you sign in again every three weeks; the CSP (`script-src 'self'`) is what protects them. Revisit if the CSP ever loosens.
- **Alerts vanish if `alertEmail` is omitted.** The budget and email subscription only exist when `-c alertEmail=...` is passed, so a local `cdk deploy` without it removes them. CI always passes it; always pass it locally too.
- **The API Lambda has read-only table access.** The ingest Lambda (phase 3) needs its own write grant; keep the two roles separate.
- **Local site development needs `-c devOrigin=true`.** localhost:5173 is not allowed on the deployed pool or API by default.
- **The deploy role is created by the stack.** The first deploy is a manual bootstrap and deploy (ask first), after which `AWS_DEPLOY_ROLE_ARN` and `DEPLOY_ENABLED` can be set.
- **Data Exports must be created in us-east-1,** while the rest of the stack is in us-east-2. The `CostWatcherExport` stack needs us-east-1 bootstrapped too (ask first), and the deploy role already trusts its bootstrap roles.
- **The CUR schema is unverified until the first export lands.** The Glue table columns (`infra/cur.py`) and the `BILLING_PERIOD=` folder layout follow the CUR 2.0 docs from memory; compare them with the first Parquet file. In particular check the timestamp type of `line_item_usage_start_date`.
- **Cross-region delivery is untested.** The export (us-east-1) writes to a us-east-2 bucket. The bucket policy must cover the whole bucket, as AWS's required policy does; a `cur/*`-only policy fails the create with "S3 bucket permission validation failed". If it fails again, check the `aws:SourceArn` patterns next. A failed first create leaves `CostWatcherExport` in ROLLBACK_COMPLETE, which must be deleted (turn off termination protection first) before redeploying.
- **Other stacks carry the `project` tag.** Added to the sibling repos on 2026-10-20; their spend is attributed once they redeploy and a day of billing lands. A resource their stacks don't tag still shows as "unattributed".
- **Project attribution applies going forward only.** The `project` cost allocation tag is activated (2026-10-20), but AWS tags only costs from activation on; earlier spend stays "unattributed".
- **The ingest never deletes a day.** If AWS drops a day from a revised month, its old item stays in DynamoDB.
- **The export is kept on stack delete.** The bucket has a retain policy because history can't be re-fetched; delete it by hand if the project is abandoned.
- **Free tier numbers come from AWS, unchecked.** The Free tier page and its alerts use the Free Tier API's usage, limit and forecast as given. Its forecast swings early in a month, so a "on pace to pass" email waits until a quarter of the allowance is used; tune `FREE_TIER_PACE_MIN` after a few months.
- **Free tier alerts fire once per allowance per month and kind** (on pace, then over). The page shows the first of several allowances in its banner only; the rest are in the list below it.
- **The Free tier page is untested with real data in a browser.** It was built from the approved mockup and unit-tested on the model only. The mockup's "cost past the free tier" card is not built: the API reports usage, not dollars.
- **After the `product` export column deploys (#44): validate and clean up.** Opaque marketplace codes not in `PRODUCT_NAMES` take `product['product_name']`, else `product['model']`, from the export. Months exported before the column existed keep raw codes.
  - [x] Verified 2026-10-28 on a probe export and then on the live table: `product_name` exists (`7zgyu5r4uonlsrnaq20qq63eo` is `Claude Sonnet 4.6 (Amazon Bedrock Edition)`). `model` was set only for some rows, so it is just the fallback.
  - [ ] Check that the `^[a-z0-9]{25}$` pattern catches every marketplace code on the bill and no native AWS code, and that two models don't merge into one name.
  - [ ] Expect at most one "billed for the first time" email per newly named model. Confirm that is all that arrives.
  - [ ] Look at the Bedrock names in the dashboard and the alert emails (commas and parentheses in free-form names).
  - [ ] Check the Athena bytes scanned per run. The whole `product` map is exported: narrow the export to the one key if Data Exports allows it.
  - [x] Deleted the temporary `costwatcher-probe` export and its `probe/` files (2026-10-28).
  - [ ] Later, remove `PRODUCT_NAMES` once the days stored under the old names have aged out.

## Found while moving the ingest to every 3 hours (#42)

- **Alerts can fire on a half-finished day.** Each alert is sent once (marker item), and the ingest now runs 8 times a day, so a spike or budget alert could fire on figures a later export refresh revises down. Consider alerting only on days before today, or holding the newest day back.
- **Skip unchanged exports.** Most runs re-query Athena and rewrite identical items; checking the export's newest object time first would skip them. Cost is well under a cent a month, so this is low priority.
- **Rename the `Daily` rule ID** in `infra/cur.py` (it replaces the rule on deploy, so do it with another infra change).

## Found while stacking the untagged resource rows (#46)

- **No way to see a full resource ID on iOS.** The ID's `title` tooltip needs a hover, and the phone rows show `shortResource`'s shortened ID, not the full one. Consider tap-to-copy the full ID.
- **Stripped Bedrock prefix hides the region.** `us.anthropic.claude-sonnet-4-6-v1:0` and `global.anthropic.…` both read `claude-sonnet-4-6-v1:0` but bill separately. Consider keeping the region, e.g. `claude-sonnet-4-6-v1:0 (us)`. The prefix match also skips `us-gov.` and non-Anthropic profiles.
- **Phone table semantics.** `display: grid/block` on the Resources table's rows and cells can drop table semantics in VoiceOver, and the DOM order (ID first) differs from the visual order. Add explicit `role`s or render a list on phones.

## Found while fixing the early-month CI failure (#55)

- **Ingest tests depend on the clock.** `ingest.handler` reads `dt.datetime.now(dt.UTC)`, so tests that call it with `{}` read two months in the first days of a month and one month otherwise. The fake Athena had states for one month only, so CI failed from Nov 1 until fixed. Consider injecting the date so tests never depend on the real clock.

## Found when the billing data was 4 days old (2026-11-17)

- **Data Exports delivered nothing for 4 days.** The newest file was from Nov 13 12:08Z until a new one landed Nov 17 13:14Z, while the export showed HEALTHY (SYNCHRONOUS refresh) and the ingest ran every 3 hours. The cause is unknown. The ingest now emails once per stalled delivery when the newest file is 48 hours old.
- **S3 keeps only the newest file per month**, so earlier gaps can't be seen. Consider logging `exportAt` per ingest run to see how often deliveries stall.

## Found while making the app open instantly (fix/instant-open)

- **A failed background refresh is silent.** The app opens on the saved costs and, if the refresh fails (API down, offline), keeps showing them with no sign that they are old. Consider a small "last updated" or "couldn't refresh" note (needs a mockup first).
- **Cached config can outlive a redeploy.** Until the refresh replaces it, the sub-pages use the saved `apiUrl`/`clientId`, so after the stack's URLs change they fail until the refresh succeeds.
- **No App-level tests.** The site tests run in node without a DOM; the snapshot logic in `App.tsx` (skip on `?code=`, keep on failed refresh) is only covered through `cache.ts`.

## Found while adding the project page (feat/project-drill-in)

- **Backfill the per-project split.** Days imported before this change show their cost as "Not split" on project and service pages. The daily run fills in the current month; rerun the ingest with `{"months": ["2026-11"]}` (and earlier) to fill older months.
- **Back link from Overview.** A project opened from Overview's legend or Top movers goes back to Breakdown ("All projects"), not Overview. Browser Back works; a back link that remembers where you came from would be nicer.
- **Drill into a service or usage type.** Services and usage types have no page of their own yet, so they are not links. The same split (which projects use a service) would make them clickable too.
- **Split caps.** Each day keeps the 30 biggest projects and the 30 biggest services, each with its 15 biggest keys (the rest under "Other"), so a month of days fits one API response (Lambda's 6 MB) and each item DynamoDB's 400 KB. Smaller projects or services show "Not split" that day. Fine for one account; per-project items would lift it.
- **Range cards change the shared range.** Overview's Month to date and Last 7 days cards set the app-wide range (the range buttons show it). Carrying the range in the link would leave the other pages' range alone.
- **Service pages (feat/service-drill-in).** Services now have their own page, and usage types link to their service's page. The back link on a detail page goes back in history, which covers the earlier "Back link from Overview" note. Days before the split need the same backfill: rerun the ingest with `{"months": [...]}`.
