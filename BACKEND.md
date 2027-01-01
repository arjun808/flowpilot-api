# FlowPilot backend rollout

## HTTP contracts

Paths are relative to /api/v1. Send a bearer access token. Successful JSON wraps the payload in `{"success":true,"data":...}`. Invalid input returns 400, missing authentication 401, insufficient privileges 403, missing or foreign resources 404, conflicts 409 and throttling 429.

| Method and path | Result |
| --- | --- |
| POST /websites | 201 with website. Body has name and public HTTP(S) url |
| PATCH /websites/:websiteId/status | 200 with website. Send only status, either active or paused |
| DELETE /websites/:websiteId | 204 empty. Removes the website, preserves audit records |
| POST /websites/:websiteId/audits | 202 with {auditId}. No body. Requires an active, due website without an outstanding audit |
| GET /audits/:auditId | 200 with report. AI data omitted for ineligible owners |
| POST /audits/:auditId/recommendations | 200 with cached or generated summary and recommendations. Requires a completed audit and current paid access. Provider failures return 502 |
| GET /admin/stats | 200 with users, subscriptions grouped by effective plan, activeWebsites, audits grouped by status and latest ten recentFailures within 24 hours. Groups use _id and count |
| GET /admin/users, /admin/subscriptions, /admin/audits | 200 with {items,page,limit,total}. Defaults page=1 and limit=20. Maximum limit 100 |

Admin endpoints require the database admin role. Provision it through trusted database administration. Manual audits allow ten requests per user per 15 minutes and recommendations five. Counters are per API process. Use a shared rate-limit store for fleet-wide enforcement.

Free allows one active site every 24 hours. Pro allows ten sites every hour. Business allows unlimited sites every 15 minutes with a 120-second queue priority boost. Intervals start at reservation. A downgrade retains the oldest active sites and pauses excess sites. Upgrades leave paused sites paused. Removing a site cannot stop HTTP requests already in flight. An inactive or absent website fails at worker pickup.

## Deployment

1. Use Node 24 and a MongoDB 6.0+ replica set or transactional cluster. Run `npm ci`, `npm run lint`, `npm run typecheck`, `npm test` and `npm run build`. Tests download a MongoDB binary on first use or accept MONGOMS_SYSTEM_BINARY.
2. Copy .env.example into secure deployment settings. Configure NODE_ENV, HOST, PORT, API_PREFIX, LOG_LEVEL, MONGODB_URI, CORS_ORIGINS (explicit frontend origins), BODY_LIMIT, TRUST_PROXY, RATE_LIMIT_WINDOW_MS, RATE_LIMIT_MAX_REQUESTS and SHUTDOWN_TIMEOUT_MS. Set distinct random JWT_ACCESS_SECRET and JWT_REFRESH_SECRET, BREVO_API_KEY, EMAIL_FROM, FRONTEND_URL, RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET, GEMINI_API_KEY, GEMINI_MODEL and TRIGGER_SECRET_KEY. Existing Razorpay validation accepts test IDs only. Keep billing in test mode until live configuration is separately validated. Preserve the raw POST /api/v1/subscriptions/webhook endpoint.
3. Drain old workers and pause scheduling during migration. Back up the database. Check for duplicate outstanding audits in mongosh and reconcile any duplicates before building indexes. Keep history by marking confirmed abandoned records failed.

```js
db.audits.aggregate([
  {$match:{status:{$in:["pending","running"]}}},
  {$group:{_id:"$websiteId",count:{$sum:1}}},
  {$match:{count:{$gt:1}}}
])
```

4. Production disables API autoIndex. From the built repository run this once with MONGODB_URI supplied in the environment. It creates declared indexes without dropping others. Verify the unique partial websiteId index on audits and unique userId index on subscriptions before accepting writes.

```sh
node -e "const m=require('mongoose');require('./dist/app');m.connect(process.env.MONGODB_URI,{autoIndex:false}).then(()=>Promise.all(Object.values(m.models).map(model=>model.createIndexes()))).finally(()=>m.disconnect())"
```

5. Verify the Trigger project in trigger.config.ts. Configure the same MONGODB_URI in the worker environment. Deploy using `npx trigger.dev@4.9.10 deploy`, start the API with `npm start`, and verify website-audit and the five-minute audit-scheduler. Monitor pending age, dispatch warnings and stale worker failures. Dispatch retries share a global key per audit. The database claim guards against late deliveries. Runs get three attempts. Cron closes expired five-minute leases and rechecks expired plans.
6. Route /api/* through the frontend HTTPS origin to the API preserving path, Cookie and Set-Cookie. Disable caching for authenticated requests. Set VITE_API_BASE_URL=/api/v1. Login, reload without an in-memory access token, verify POST /api/v1/auth/refresh returns 200 and rotates the HttpOnly Secure SameSite=Lax cookie, then verify GET /api/v1/auth/me succeeds with the new bearer token. Keep refresh tokens out of browser storage.

## Static audit scope

FlowPilot checks robots.txt before crawling, including redirect targets. Missing policies (404 or 410) allow crawling. Unavailable policies block it. The registration reachability probe is separate. The crawler examines the homepage and up to five linked same-origin HTML pages, plus metadata checks. Each fetch allows three redirects, ten seconds and 1 MiB. Static HTML checks cannot evaluate JavaScript rendering, authenticated flows, browser layout, real-user performance, full accessibility compliance or comprehensive security.
