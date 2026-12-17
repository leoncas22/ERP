# ADR-010 — Frontend stack and monochrome enforcement

| Field | Value |
|---|---|
| Status | **Proposed** (2026-12-16) |
| Deciders | Product Owner (approval); Product Architect (proposal) |
| Related | [08 §13.1](../08-system-architecture.md#131-frontend), [07 UI/UX](../07-ui-ux-design-requirements.md) |

## Context
The UI must follow the mandatory monochrome design system:
- only #FFFFFF and #000000 plus neutral opacity steps;
- a black sidebar, with the selected item as a white surface with black text;
- no colour accents, gradients or rainbow charts (PRD §11, 07 UX-PRN, UX-TOK).

It must be WCAG 2.2 AA (UX-A11Y-01…07), responsive including handheld task screens (UX-RSP-01…05), bilingual EN/ID with company-locale formatting (UX-L10N-01…04), and support dense server-side tables and keyboard-first line entry (UX-TBL, UX-FRM). The PO direction is React, TypeScript, Vite, Tailwind CSS and TanStack Query.

## Problem
How do we build the SPA so that the design system is enforced by construction rather than by review alone, while meeting accessibility and data-heavy UI needs?

## Options considered
1. Tailwind with its default palette, relying on review.
2. **Tailwind with the colour palette replaced by 07 tokens only**, plus lint banning arbitrary colour values; headless accessible primitives.
3. A styled component library (Material, Ant Design) re-themed to monochrome.

## Decision
**Option 2.** The stack:
- React, TypeScript and Vite;
- Tailwind with a theme exposing **only** the 07 tokens; arbitrary colour values are banned by lint;
- Radix UI primitives for accessible behavior;
- TanStack Query for server state and TanStack Table (headless) for server-side tables;
- React Hook Form with Zod (schemas shared with the API);
- React Router; i18next for strings, with the Intl API for numbers, currency and dates in the company locale and timezone.

The chart library is chosen in 12 under UX-CHT-01…06: series distinguished by pattern, dash and marker, never hue.

## Rationale
- **Colour cannot be introduced accidentally:** a non-token class does not exist (UX-PRN-01, UX-TOK-01…08).
- **Accessible behavior without visual baggage:** headless primitives provide keyboard and ARIA patterns. Styled libraries (Option 3) carry visual opinions and colour semantics that would need constant overriding.
- **Data-heavy screens fit TanStack:** server-side pagination, sorting and filtering (NFR-PERF-01) is a natural fit for TanStack Query and Table.

## Consequences
- **Positive:** design conformance is checkable in CI (lint, plus axe-core accessibility tests); a consistent look across modules.
- **Negative:** more component-building effort than a styled library; the team maintains its own component set (the 07 component inventory).
- **Security note:** the SPA never stores tokens in JavaScript-readable storage (ADR-006) and never computes authoritative values (PC-11).

## Related requirements
PRD §11, D-15, NFR-USA-01…06, UX-PRN-01…05, UX-TOK-01…08, UX-A11Y-01…07, UX-RSP-01…05, UX-TBL-01…10, UX-FRM-01…10, UX-CHT-01…06, UX-L10N-01…04, FR-WHS-07, FR-L10N-01, FR-L10N-03.
