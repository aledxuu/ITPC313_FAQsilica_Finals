# ADR-004: A lightweight Express API gateway instead of a gateway product

Status: Accepted
Date: 2026-11-30
Deciders: Jessa Angela Sabueto, Joey Manlapas

## Context
We need one entry point for token issue and verification, rate limiting, routing and Swagger UI, with little setup time, and every member must be able to explain and change it at the defense.

## Options considered
1. Kong or Traefik – production-grade; a separate configuration language and plugins to learn.
2. Nginx reverse proxy – fast; JWT checks and per-user rate limits need extra modules.
3. Express with http-proxy-middleware, express-rate-limit and jsonwebtoken – same language as the services, about 120 lines.

## Decision
We chose option 3.

## Consequences
Lower raw throughput than Nginx, acceptable at 50 concurrent users (QA2 p95 359 ms through the gateway). Services re-verify the token, so the gateway is not the only security control. Moving to Kong later does not change any service contract.
