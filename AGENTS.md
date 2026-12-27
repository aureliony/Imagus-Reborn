# Repository Guidelines

## No Real Third-Party Domains in Public Code or Tests

- Do not hardcode real third-party domains, hostnames, or URLs in functional code (`src/`, `scripts/`, `build.ts`), code comments, or tests (`test/`).
- In tests, use RFC 2606 fictional domains via `TEST_DOMAINS` in `test/helpers/domains.ts` (extend `TEST_DOMAINS` with additional `.example` entries rather than introducing real domains).
