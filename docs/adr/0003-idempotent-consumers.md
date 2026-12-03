# ADR-003: Idempotent consumers with a processed-message table

Status: Accepted
Date: 2026-11-06
Deciders: Alex Mendoza Jr., Faith Red

## Context
RabbitMQ delivers at least once, and the outbox relay may publish a message twice after a crash. QA4 requires exactly one disbursement per activity across 1,000 replayed messages.

## Options considered
1. Trust the broker to deliver once – nothing to build; fails on redelivery after a crash.
2. Unique constraint on `disbursement.proposal_id` only – stops duplicates of this one event type; does not cover the AAWS and notification consumers.
3. `processed_messages(event_id)` insert in the same transaction as the business change, plus the unique constraint – general and testable.

## Decision
We chose option 3.

## Consequences
One extra insert per message. Measured: 1,010 copies of one approval (1,000 with the same event id, 10 with new ids) produced exactly 1 disbursement and one earmark.
