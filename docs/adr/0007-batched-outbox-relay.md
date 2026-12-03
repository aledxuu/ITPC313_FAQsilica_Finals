# ADR-007: Batch the outbox relay and drain continuously

Status: Accepted
Date: 2026-12-03
Deciders: Alex Mendoza Jr., Faith Red

## Context
The first QA1 load run failed: every disbursement timed out after 30 s. The relay published 50 rows every 500 ms (at most 100 events/s) and waited for a broker confirm per message, while the QA2 run had produced about 200 status events/s. Approval events waited behind a backlog of 12,000 status events.

## Options considered
1. Separate outbox tables per event type so approvals skip the status backlog – more tables and relays.
2. Larger batches with one confirm per batch, and keep draining until the outbox is empty instead of waiting for the next tick.

## Decision
We chose option 2: batches of 500, one `waitForConfirms()` per batch, one UPDATE per batch, loop until a batch is not full.

## Consequences
The 12,000-row backlog cleared in a few seconds after the change. A broker failure mid-batch can republish up to 500 rows; idempotent consumers (ADR-003) absorb that. QA1 must be re-run on the defense laptop to record the final figure.
