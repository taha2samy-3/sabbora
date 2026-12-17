# 0010: Biome for Linting and Formatting

- **Status:** Accepted
- **Date:** 2026-12-16

## Decision
Use `@biomejs/biome` as a single tool for both linting and formatting instead of ESLint + Prettier.

## Alternatives
ESLint + Prettier: more plugins (such as full React hooks rules), but slower and requires multiple configs.

## Consequences
If we ever need a rule that Biome does not support, we can add ESLint with a minimal config scoped to that specific rule.
