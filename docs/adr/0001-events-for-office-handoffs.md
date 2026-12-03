# ADR-001: Use events through a broker for office-to-office hand-offs

Status: Accepted
Date: 2026-11-05
Deciders: Jessa Angela Sabueto, Alex Mendoza Jr.

## Context
When SASO gives final approval, FBS must create a disbursement request. FBS can be down at that moment, and QA3 requires 0 lost approvals and recovery within 60 seconds after FBS returns.

## Options considered
1. Synchronous REST call AAWS -> FBS – simple; but the approval fails or is lost when FBS is down.
2. Shared database table polled by FBS – no broker to run; but couples the two schemas and breaks database-per-service.
3. Publish `activity.approved` to a message broker – decoupled and durable; adds a broker to operate.

## Decision
We chose option 3 because only a durable queue meets QA3 and lets AAWS keep working while FBS is down.

## Consequences
Eventual consistency: the disbursement appears shortly after approval, not in the same request. We must handle duplicates (ADR-003) and keep events in sync with the database (ADR-005). Measured: 20 approvals while FBS was stopped, 0 lost, all processed 1.2 s after restart.
