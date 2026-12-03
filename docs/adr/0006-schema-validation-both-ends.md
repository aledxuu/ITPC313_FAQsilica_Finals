# ADR-006: JSON Schema validation at both ends of each message

Status: Accepted
Date: 2026-12-02
Deciders: Joey Manlapas, Faith Red

## Context
QA8 requires that payloads crossing a boundary contain only canonical fields. Bad data must not reach FBS, and retrying bad data never helps.

## Options considered
1. Validate only at the producer – less work; a buggy producer still poisons the consumer.
2. Validate at producer and consumer with the shared schemas in `contracts/schemas` – double check, one source of truth.

## Decision
We chose option 2 with Ajv (draft 2020-12). A message that fails validation is dead-lettered at once, without retries.

## Consequences
A schema change needs a `schemaVersion` change and a coordinated release. Measured: an approval event carrying an extra `studentId` went straight to `fbs.activity-approved.dlq` and created no disbursement.
