# FlowPilot engineering decisions

## Billing and cancellation

FlowPilot uses Razorpay Orders in test mode for one-time purchases of 30 days of access. Manual renewal avoids a recurring debit mandate. The trade-off is that the customer must pay again to continue after expiry. The same plan cannot be selected again from the current UI until expiry. A paid switch starts a fresh 30-day period at capture processing time. Remaining days are not prorated.

### Payment state and plan changes

- POST /api/v1/subscriptions/checkout requires authentication. The API chooses INR and the price in paise from the plan configuration and associates the order with the authenticated account. The checkout callback only starts bounded polling of GET /api/v1/subscriptions/me.
- Configure the test webhook at https://flowpilot-api-erwk.onrender.com/api/v1/subscriptions/webhook for both payment.captured and payment.failed. Keep RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET and the separate RAZORPAY_WEBHOOK_SECRET in the API environment. Use the same webhook secret in the Razorpay dashboard. The API verifies the signature over the original bytes before parsing and checks order, amount, currency and event status.
- A failed attempt marks an unpaid order failed. The existing plan stays unchanged. A successful retry on that order can still activate it. Closing the checkout dialog alone is not proof of failure. Unrelated orders and unsupported event types are acknowledged without changing entitlements.
- A capture stores the payment ID, changes the subscription, enforces the active website limit and recalculates audit schedules in one MongoDB transaction. Duplicate captures and late failures cannot extend or revoke paid access. The newest successfully applied checkout revision wins regardless of webhook delivery order. Creating or failing a later order does not invalidate an earlier payment.
- The authenticated Downgrade to Free action calls POST /api/v1/subscriptions/downgrade. It records cancellation time for the paid period, immediately activates Free, keeps the oldest active site and pauses excess sites without deleting reports. Later upgrades leave paused sites paused. No refund is issued automatically. This integration creates no recurring Razorpay subscription IDs, so there are no subscription.updated or subscription.cancelled gateway events to map. Paid changes are driven by captures and cancellation is app-managed.
- A late capture for an order superseded by cancellation or a newer paid plan is recorded as paid with needsReview=true without restoring the old plan. Monitor the warning and review these payments against the gateway for manual resolution or refund. Orders predating revision tracking share revision zero. Reconcile outstanding legacy orders before rollout because their relative checkout order is unknown.

### Verification

Run npm test -- --runTestsByPath tests/billing.test.ts. The tests use isolated MongoDB transactions, mocked Razorpay order creation and locally signed HTTP webhook bodies. For a deployed test, verify a failure leaves the current plan unchanged, then complete a test checkout and check that only the signed capture grants access. Replay the capture and check that expiry is unchanged. Downgrade and verify the extra websites pause.

References: [Razorpay payment events](https://razorpay.com/docs/webhooks/payments/) and [webhook validation](https://razorpay.com/docs/webhooks/validate-test/).

## Three engineering trade-offs

1. **Hosted jobs and MongoDB reservations.** Trigger.dev supplies cron, concurrency and retries in place of a Redis queue or an in-process timer. This avoids a second datastore and keeps work out of HTTP requests, at the cost of separate deployment, credentials and platform limits. An API or worker must reach the same database.
2. **Static analysis with bounded network access.** Cheerio and pinned HTTP requests keep resource use predictable. A browser would measure rendering and JavaScript-driven content more accurately. PageSpeed and Core Web Vitals are omitted. See the scoring rules below.
3. **Manual billing and independent AI.** A 30-day purchase is simpler to reconcile than auto-renewal, but requires explicit repurchase. Gemini runs separately so its latency and availability cannot invalidate an audit. Recommendations may arrive later and free-tier quotas can delay them.

## Scheduling, recovery and entitlement

Free allows one active site every 24 hours. Pro permits ten, hourly. Business permits unlimited sites every 15 minutes with a queue priority boost. Creation, resumption, manual reservations and worker claims serialize through the subscription websiteRevision write. The manual endpoint and scheduler share the same due check. A transaction inserts a pending record and advances nextAuditAt. A partial unique index limits each site to one pending or running audit. The scheduler checks due sites and retries pending dispatch in batches of 25. Global keys are derived from audit IDs.

The worker rechecks ownership, activity and account access. Only the claiming run can complete its record. Three attempts use exponential backoff. The scheduler closes abandoned five-minute leases as failed. An edit cannot redirect pending work. Changing a URL keeps the existing interval and historical reports. Downgrade recalculates intervals and pauses excess sites in creation order. Disabling an account invalidates sessions and reset tokens, stops new work and closes pending audits. Existing network requests may finish. Re-enabling preserves manually paused sites.

A paid claim marks AI pending when saving the completed report. The independent task has three attempts with backoff, a two-run queue and a two-minute database lease shared with manual generation. The five-minute scheduler reconciles dispatch failures. A 15-minute global key reduces duplicate scheduling. Eligible users must still have a current paid plan and enabled account at generation and before saving results. A successful response is cached. Failed or older reports allow manual generation. Automatic AI is not retroactive. No production scores, websites, billing or AI outputs are mocked. Brevo sends reset mail. Tests use mocks and a real temporary MongoDB replica set.

## Scoring and test evidence

The crawler examines the landing page and up to five same-origin links. Each page contributes ten binary checks. Security tests HTTPS. Performance tests fetch time up to 2,000 ms. SEO tests title, description, exactly one H1, canonical and parseable JSON-LD. Accessibility tests image alt attributes, input labels and document language. SEO also includes three site checks for robots.txt, XML sitemap and no failed sampled links. Each category and overall score is the rounded percentage of its checks that pass. The overall score counts each check once, so categories with more checks contribute more. Failed checks become issues with category, code, guidance and page URL or site scope. HTTP status, heading count and HTML body bytes are descriptive. Bytes exclude subresources. Old reports keep their original data.

Local live crawler observations on 1 January 2027, without fixture responses or production database writes:

| Requested URL | Pages | Landing HTML bytes | SEO | Performance | Security | Accessibility | Issues | Overall |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| https://nodejs.org | 5 | 551765 | 75 | 100 | 100 | 93 | 8 | 85 |
| https://expressjs.com | 6 | 88959 | 79 | 100 | 100 | 100 | 7 | 89 |

These are snapshots. Page content, redirects, site policies and network timing affect future runs.

## Sessions and scale

Access JWTs expire after 15 minutes. Seven-day refresh cookies rotate using an atomic comparison of the stored SHA-256 token hash. Login creates a separate session. Logout revokes that session, and password reset revokes all sessions. Protected requests check session validity and the current database role.

At 10,000 users with one hourly website each, average demand would be about 167 audits/minute. A batch of 25 every five minutes schedules only five per minute under sustained backlog. This is a first bottleneck even before provider quotas. Measure oldest pending age and completion latency. Partition due sites, page through batches, spread reservations over the interval and scale workers with per-origin limits. Move rate limiting to a shared store. Index site history, cap retention or archive old reports, measure database write conflicts and budget Gemini requests independently.
