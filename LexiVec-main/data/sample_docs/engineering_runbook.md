# Payments Platform Engineering Runbook

## Service Overview
The Payments Platform handles card authorization, ledger settlement, and merchant webhook delivery across two active regions (`us-west-2` primary and `eu-central-1` secondary). Peak traffic averages 4,800 transactions per second with a p99 latency target of 180 ms.

## Handling Database Connection Pool Exhaustion
When alert `pg_pool_saturation_high` fires above 90% utilization for more than 120 seconds, do not immediately restart the primary API deployment. A rolling restart during saturation triggers a thundering herd that doubles connection churn.

Follow these mitigation steps in order:
1. Inspect active locks and long-running queries in the read-write pool using the internal diagnostics endpoint (`GET /internal/db/active-queries`).
2. Identify any transaction open longer than 30 seconds originating from the batch settlement worker (`settlement-cron-v2`).
3. Pause the settlement worker by scaling its replica count to zero (`kubectl scale deploy settlement-cron-v2 --replicas=0`).
4. Confirm pool utilization drops below 65% within three minutes before re-enabling merchant retry queues.
5. Once stable, redeploy `settlement-cron-v2` with batch size reduced from 500 to 150 rows.

## Zero-Downtime Deployment Rollbacks
Every production release ships through a staged canary pipeline: 5% traffic for 10 minutes, 25% traffic for 15 minutes, then 100% traffic. If checkout authorization errors rise by more than 0.3% above the 7-day baseline or p99 latency crosses 350 ms, halt the rollout immediately.

Rollback procedure:
1. Pin traffic to the previous immutable release artifact using the deployment controller (`deploy rollback --service=checkout-api --to=previous-stable`).
2. Verify webhook dispatcher offsets have not drifted beyond 5,000 events.
3. Post the rollback timestamp and affected release SHA in the `#payments-ops` channel.
4. Keep the failed container logs retained for 14 days to support root-cause analysis.

## Regional Failover Drill Checklist
Before triggering a regional DNS shift from `us-west-2` to `eu-central-1`, confirm PostgreSQL logical replication lag is under 2 seconds and Redis session mirrors report healthy heartbeats. Drain in-flight settlement batches gracefully for 45 seconds before promoting the EU replica. Expect brief elevated read latency during the first two minutes as warm connection pools re-establish.
