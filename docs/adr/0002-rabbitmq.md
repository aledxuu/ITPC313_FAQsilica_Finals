# ADR-002: RabbitMQ as the message broker

Status: Accepted
Date: 2026-11-05
Deciders: Alex Mendoza Jr., Joey Manlapas

## Context
We need durable queues, dead-lettering, and a light footprint on one laptop, learned within three weeks.

## Options considered
1. RabbitMQ – per-queue durability, dead-letter exchanges and message TTL built in, management UI, one container; lower throughput than Kafka, which we do not need.
2. Apache Kafka – high throughput and replay; heavier to run, no per-message dead-letter queue, steeper learning curve.
3. Redis Streams – very light; weaker dead-letter tooling and less course material.

## Decision
We chose RabbitMQ because dead-letter exchanges, TTL-based retry queues and the management UI directly support the reliability requirements and the failure demonstration.

## Consequences
No long-term event replay; the outbox table and the audit log keep the history we need. Topology (exchange `sao.events`, DLX `sao.dlx`, queue/retry/dlq per consumer) is declared in code by `shared/messaging.js`.
