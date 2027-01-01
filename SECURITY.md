# Security and known gaps

## Access and credentials

- Registration assigns the user role. Passwords use bcrypt. Reset links use random single-use tokens stored as hashes with 15-minute expiry. Brevo delivers the link.
- Access JWTs stay in browser memory. Refresh tokens use HttpOnly cookies scoped to the API auth path with SameSite=Lax and Secure in production. Sessions support atomic rotation and revocation. Login checks the account again when creating the session.
- Admin authorization checks the stored role. List endpoints select permitted fields. Admin accounts are protected from disable operations. Keep separate low-privilege test accounts and provision admin roles privately.
- Set explicit trusted origins and proxy hops. Keep keys in hosting environment settings. Use separate environments for tests and production. Never commit .env files or include session cookies, payment secrets or reset URLs in recordings or issue reports.

## Boundaries

The webhook authenticates raw bytes with HMAC before parsing. Order ownership, amount and currency come from stored records. Captures and subscription changes are transactional. Late conflicting charges require operator review.

The website validator accepts public HTTP(S) origins without credentials or custom ports. It checks every resolved address and pins the selected IP while preserving TLS hostname checks. Each redirect is revalidated. Fetches have a 10-second timeout, 1 MiB response limit and three-redirect cap. Crawling checks robots rules. A separate initial reachability probe validates registration and URL edits. This product does not establish website ownership. Only audit sites you are authorized to monitor.

Gemini receives allowlisted numeric and boolean metrics including text lengths. Response JSON is schema-checked and rendered as text. Raw HTML and URLs are excluded from the AI input. AI suggestions are advisory. Stored reports can include page text and URLs. Avoid crawling URLs containing sensitive data.

## Limitations and operations

Rate limits are process-local. Use a shared limiter, network egress policy, strict origin enforcement and additional abuse monitoring for a larger deployment. Private network filtering alone cannot prevent every proxy or DNS configuration risk. Account suspension cannot interrupt an HTTP request already sent. A worker crash after provider acceptance may repeat an external request even when only one result is saved. Provider quotas and availability affect delivery. Static checks are not penetration testing or compliance certification.

Before deployment verify indexes, database backups, least-privilege access, log redaction and cookie behavior. Rotate suspected exposed credentials at the provider, update every affected runtime and revoke compromised sessions. Report vulnerabilities privately to the repository owner using a redacted request ID and reproduction steps.
