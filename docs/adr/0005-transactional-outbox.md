# ADR-005: Transactional outbox for publishing events

Status: Accepted
Date: 2026-12-01
Deciders: Alex Mendoza Jr.

## Context
If AAWS saves an approval and crashes before publishing, the event is lost. If it publishes first and the save fails, FBS pays for an approval that does not exist. The broker may also be down when SASO approves.

## Options considered
1. Publish right after commit – simple; loses events on a crash or broker outage.
2. Transactional outbox – write the event to an `outbox` table in the same transaction as the business change; a relay publishes unsent rows and marks them sent.

## Decision
We chose option 2, in AAWS and FBS (`shared/outbox.js`).

## Consequences
A relay loop to run and test; events are published up to 500 ms after commit. Measured: 10 approvals while RabbitMQ was stopped were all delivered 1.9 s after it restarted.
