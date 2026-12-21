# Merchant API Error Codes & Rate Limit Guide

## Authentication and Token Rotation
All merchant requests authenticate with signed Bearer tokens issued against a scoped client ID. Access tokens expire every 60 minutes to minimize blast radius. Rotate production signing keys every 90 days using dual-key overlap windows so active webhooks continue validating without interruption during cutover.

## Rate Limit Tiers
- Sandbox tier: 25 requests per second per workspace, burst ceiling of 50 requests.
- Standard tier: 200 requests per second per workspace, burst ceiling of 400 requests.
- Enterprise tier: 1,500 requests per second per workspace with dedicated regional ingress capacity.

When a client exceeds its quota, the gateway responds with HTTP `429 Too Many Requests`, includes the header `Retry-After` specifying seconds to wait, and logs error code `ERR-4291`.

## Structured Error Reference

### ERR-4018 — Expired Signature Timestamp
Indicates the webhook verification timestamp header is more than 300 seconds skewed from server UTC time. Ensure host machines synchronize clocks via NTP and retry with a freshly signed request header.

### ERR-4291 — Workspace Rate Limit Exceeded
Triggered when sustained traffic crosses the assigned tier ceiling. Implement exponential backoff with jitter starting at 250 ms and capping at 8 seconds across at most 5 retries.

### ERR-5034 — Upstream Acquirer Timeout
Returned when a card network acquirer fails to respond within 4.5 seconds. Do not treat `ERR-5034` as a hard decline. Check transaction status using the idempotency key (`Idempotency-Key` header) before resubmitting any charge to avoid duplicate billing.

### ERR-5092 — Idempotency Payload Mismatch
Occurs when a client reuses an existing `Idempotency-Key` within 24 hours alongside a modified request body (for example, a different dollar amount or currency code). Generate a fresh UUID v4 key for any altered payment payload.

## Retry Safety Guidelines
Only idempotent endpoints (`GET`, `DELETE`, and `POST` calls carrying a valid `Idempotency-Key`) may be automatically retried on network timeouts or `5xx` responses. Non-idempotent requests without deduplication keys must surface the ambiguity to the operator queue rather than blindly resending.
