# STOCKWISE — 07 UI/UX Design Requirements

| Field | Value |
|---|---|
| Document | 07 — UI/UX Design Requirements |
| Version | **1.1 — APPROVED** (Approved by PO 2026-12-16; v1.1 records the PO decisions on A-22…A-24, OI-05-1, OI-05-2 and stock-count variance posting) |
| Date | 2026-12-16 |
| Baseline | [PRD v1.2](02-prd.md) §11 (mandatory) · [03 FRS](03-functional-requirements.md) · [05 Permissions](05-role-permission-matrix.md) |
| Visual identity | **Minimalist Monochrome Enterprise UI** (mandatory, every module, every phase) |

> **Precedence rule.** If any requirement in this or another document conflicts with the monochrome identity, the monochrome identity wins and the conflict is logged as a defect. There are no exceptions for "brand", "status", "charts", "marketing" or "dark mode".

## 0. Conventions
- Requirement IDs follow the pattern `UX-<AREA>-NN`. Each area traces to PRD §11.x (see the "PRD" column).
- **MUST** applies unless a row says SHOULD.
- Measurements are in CSS pixels. Colors are written as hex or rgba of black/white **only**.

---

## 1. Principles (PRD §11.1)

| ID | Requirement | PRD |
|---|---|---|
| UX-PRN-01 | **Monochrome only.** Base colors #FFFFFF and #000000; neutrals exist only as black or white at the opacity tokens of §2. No hue, ever: no accent, semantic, chart or brand colors. | §11.1, §11.2 |
| UX-PRN-02 | **Hierarchy without hue.** Emphasis comes from contrast, weight, size, spacing, borders, dividers, surface level, icon, shape and position. | §11.1 |
| UX-PRN-03 | **Function first.** Every visible element supports a task. No decorative illustrations, hero imagery, mascots, background patterns or ornamental icons. | §11.1 |
| UX-PRN-04 | **Density with legibility.** Screens favor information density appropriate to enterprise work, kept readable through alignment, rhythm and restraint. | §11.1 |
| UX-PRN-05 | **One system.** All modules use the same tokens, components and patterns. A module may not introduce its own visual dialect. | §11.1 |

**Anti-patterns (rejected in review):**
- Gradient or glassmorphic KPI cards
- Colored "success/warning/danger" badges
- Rainbow or pastel charts
- Neon focus glows
- Large hero headers inside the app
- Icon-in-colored-circle tiles
- Emoji status markers
- Avatar-heavy dashboards
- Drop shadows on every card
- "Glow on hover" effects

---

## 2. Design tokens (PRD §11.2, §11.3)

### UX-TOK-01 · Light theme color tokens (default)
| Token | Value | Usage |
|---|---|---|
| `color.ink.100` | #000000 | Primary text, headings, primary button fill, selected states, strong borders, chart primary mark |
| `color.ink.64` | rgba(0,0,0,0.64) ≈ #5C5C5C | Secondary text, metadata, placeholder, helper text |
| `color.ink.48` | rgba(0,0,0,0.48) ≈ #858585 | Minimum for input/control borders and meaningful icons |
| `color.ink.38` | rgba(0,0,0,0.38) | Disabled text and controls only |
| `color.ink.12` | rgba(0,0,0,0.12) | Dividers, table row rules, chart gridlines |
| `color.ink.04` | rgba(0,0,0,0.04) | Hover row/surface, skeleton loading blocks |
| `color.paper.100` | #FFFFFF | App background, surfaces, text on black |
| `surface.sidebar` | #000000 | Sidebar background (D-15) |
| `surface.sidebar.selected` | #FFFFFF | Selected nav item block (D-15) |
| `color.on-black.100` | #FFFFFF | Text/icons on black surfaces |
| `color.on-black.64` | rgba(255,255,255,0.64) | Secondary text on black (sidebar group labels) |
| `color.on-black.12` | rgba(255,255,255,0.12) | Hover on black; dividers on black |

### UX-TOK-02 · Dark theme tokens (optional, strict inversion)
| Light token | Dark value |
|---|---|
| `color.paper.100` (background) | #000000 (or near-black #0A0A0A, decided once per product) |
| `color.ink.100` (text) | #FFFFFF |
| `color.ink.64` | rgba(255,255,255,0.64) |
| `color.ink.48` | rgba(255,255,255,0.48) |
| `color.ink.38` | rgba(255,255,255,0.38) |
| `color.ink.12` | rgba(255,255,255,0.12) |
| `color.ink.04` | rgba(255,255,255,0.06) |
| Primary button | White fill, black text |
| Sidebar | Remains black; separated from content by a 1 px `rgba(255,255,255,0.12)` rule. Selected item stays a white block with black text |

### UX-TOK-03 · Contrast minimums
- Information-bearing text ≥ `ink.64` (≈ 6.7:1 on white). Body text is always `ink.100`.
- Large text (≥ 18.66 px bold or ≥ 24 px) is never below `ink.64`.
- Control boundaries and meaningful icons ≥ `ink.48` (≥ 3:1).
- Disabled elements (`ink.38`) are exempt but must also be indicated by a non-visual state (`aria-disabled`).
- The same minimums apply in dark mode.

### UX-TOK-04 · Elevation
- Default surfaces are flat. Separation comes from 1 px `ink.12` rules.
- A single overlay elevation is allowed for menus, popovers, modals and drawers: `0 4px 16px rgba(0,0,0,0.16)` in light mode, and a 1 px `rgba(255,255,255,0.24)` border with no shadow in dark mode.
- No colored, glowing or multi-layer shadows.

### UX-TOK-05 · Borders and radius
- Border widths: 1 px (default), 2 px (focus, error, selected-row rule, attention status).
- Radius: 0 px (default for tables, cards, inputs, buttons); 2 px allowed for status pills and checkboxes.
- No pill-shaped primary buttons.

### UX-TOK-06 · Spacing and grid
- 4 px base unit. Scale: 4 · 8 · 12 · 16 · 24 · 32 · 48 · 64.
- Content area: 12-column grid, 24 px gutters (desktop), 16 px (tablet), 12 px (handheld).
- Maximum readable form width: 960 px. Tables use full width.

### UX-TOK-07 · Iconography
- One outline icon set with a consistent 1.5 px stroke, square caps, sizes 16/20/24, in `ink.100` (or `ink.64` when secondary).
- Icons never carry meaning alone: text or an accessible label always accompanies them.
- No filled colored icons and no icon backgrounds.
- Status glyphs: ○ (dashed), ◐, ●, ✕, ! (triangle outline), ✓. They are part of the icon set, drawn in black/white.

### UX-TOK-08 · Motion
- Transitions ≤ 200 ms, ease-out, opacity/translate only.
- No bouncing, parallax, shimmer gradients or animated backgrounds.
- Respect `prefers-reduced-motion` (motion removed).
- The skeleton loading state is a static `ink.04` block, or an opacity pulse of ≤ 1 cycle/s.

---

## 3. Typography (PRD §11.5)

| ID | Requirement |
|---|---|
| UX-TYP-01 | **Typeface:** one open-license sans-serif with tabular numerals and full Latin coverage. **Selected: Inter** (resolves PRD §18.3; IBM Plex Sans is the fallback if a licensing or rendering issue arises). System fallback stack: `Inter, "Segoe UI", Roboto, Arial, sans-serif`. No second display face. |
| UX-TYP-02 | **Scale** (size/line-height px, weight): Page title 20/28 600 · Section heading 16/24 600 · Sub-heading 14/20 600 · Body 14/20 400 · Table cell 14/20 400 (compact 13/18) · Table header 12/16 600 UPPERCASE +0.04em · Label 12/16 600 · Metadata/helper 12/16 400 `ink.64` · KPI value ≤ 28/32 600 · Button 14/20 600. Nothing larger than 28 px inside operational screens. |
| UX-TYP-03 | **Numerals and amounts:** `font-variant-numeric: tabular-nums` for all numbers. Right-aligned in tables and totals. Currency is formatted per company locale (IDR default `Rp 1.500.000`, 0 decimals). Quantities use the UoM precision. Negative values use a leading minus sign (−) and **are never color-coded**. Bold is allowed for totals. |
| UX-TYP-04 | **Dates/times:** shown in company timezone using the company locale format. Document date and posting timestamp are labelled distinctly ("Document date", "Posted at") wherever both exist (VAL-05a). Relative times ("2 h ago") only as secondary metadata next to an absolute time. |
| UX-TYP-05 | **Casing and labels:** sentence case for labels, buttons and headings; UPPERCASE only for table headers and status labels. No truncation of status labels; other truncation shows a full-text tooltip and remains accessible. |

---

## 4. Layout and navigation (PRD §11.4)

| ID | Requirement |
|---|---|
| UX-LAY-01 | **App shell:** fixed left sidebar, top bar 56 px, content area with page header. The content scrolls independently; the sidebar and top bar stay fixed. |
| UX-LAY-02 | **Sidebar (D-15):** black surface (`surface.sidebar`), white text and icons. 240 px expanded, 64 px icon rail when collapsed; the state is remembered per user. **Selected item: a white block (`surface.sidebar.selected`) with black text and icon, full width, 0 radius.** Hover: `on-black.12`. Group labels: 12/16 UPPERCASE `on-black.64`. Group order: Operations, Purchasing, Sales, Inventory, Finance, Reports, Administration. The product wordmark "STOCKWISE" is set in white Inter 600 at the top; there is no logo color. |
| UX-LAY-03 | **Top bar:** white surface with a bottom 1 px `ink.12` rule. It contains, left to right: the **context switcher** (Tenant › Company › Branch, always visible, bold company name), global search, language switch (EN/ID), notifications bell with a count, and the user menu (profile, theme, sign out). Switching context opens a confirmation dialog when unsaved changes exist. |
| UX-LAY-04 | **Page header:** breadcrumb (12/16 `ink.64`) → page title (20/28) → document number + status indicator → actions aligned right: **one** primary (black fill, white text), secondary actions outlined (1 px `ink.100`), the rest in an overflow menu. Primary destructive actions are never the primary button. |
| UX-LAY-05 | **Content grid:** sections are separated by 32 px and a 1 px `ink.12` rule or a section heading. Cards are used only for dashboard KPI tiles. No nested cards. |
| UX-LAY-06 | **Role-based navigation:** only modules and actions the user holds permissions for are shown (05). The server remains authoritative; hidden ≠ authorized. An empty module group is not rendered. |

---

## 5. Dashboard (PRD §11.4, RPT-01)

| ID | Requirement |
|---|---|
| UX-DSH-01 | **Structure:** row 1 has task queues (actionable counts linking to filtered lists); row 2 has at most 4 KPI tiles; row 3 has at most 2 charts or tables. Dashboards fit without horizontal scroll at ≥ 1280 px. |
| UX-DSH-02 | **KPI tile:** white surface, 1 px `ink.12` border, label 12/16 UPPERCASE `ink.64`, value ≤ 28 px tabular, optional comparison in text ("+4.2% vs Nov") without arrows in color. A trend arrow glyph may be used in black. No sparkline colors; sparklines are single black lines. |
| UX-DSH-03 | **Task queues:** list rows with count, label and a chevron; attention items (OVERDUE, BELOW_REORDER, pending approvals older than 48 h) use the Attention status treatment (§11). |
| UX-DSH-04 | **Freshness:** each dashboard shows "As of HH:MM (timezone)" top-right; stale data (> configured lag) shows an Attention notice. |
| UX-DSH-05 | **Role dashboards:** content per FR-RPT-01. Widgets the user lacks permission for are omitted, never shown empty or disabled. |

---

## 6. Data tables (PRD §11.7)

| ID | Requirement |
|---|---|
| UX-TBL-01 | **Server-side** pagination, sorting and filtering. Page sizes 25/50/100. Total count shown, or "≈" with an estimate for very large sets. Infinite scroll is not used for business lists. |
| UX-TBL-02 | **Sticky header** and frozen key column (document number / item code). Horizontal scroll only with the key column frozen. |
| UX-TBL-03 | **Columns:** resizable, hideable and reorderable; the layout is saved per user (RPT-04). Default column sets are defined per list in screen specs. |
| UX-TBL-04 | **Density:** Comfortable (row 44 px) and Compact (row 32 px, 13/18 text); per-user preference. |
| UX-TBL-05 | **Row states:** 1 px `ink.12` row rules; hover `ink.04`; selected row = 2 px black left rule + `ink.04`. Attention rows carry the status indicator, not a row color. No zebra striping. |
| UX-TBL-06 | **Alignment:** text left; numbers, quantities and amounts right with tabular numerals; dates left; status in a dedicated column, left. Units shown in header ("Qty (PCS)") or as a suffix. |
| UX-TBL-07 | **Filters:** a filter bar with search plus 3–5 key filters inline; an "All filters" drawer; active filters shown as outlined chips with ✕ and "Clear all". Filter values persist in the URL for shareable views (scope still enforced server-side). |
| UX-TBL-08 | **Bulk actions:** on selection, a black action bar appears above the table (white text) with the count and available actions. Bulk actions apply only to rows the user can act on, and the result summary lists any skipped rows with reasons. |
| UX-TBL-09 | **States:** empty (short sentence + primary action if permitted), loading (skeleton rows `ink.04`), error (bordered notice with ! icon + retry), no permission (neutral message, no data hints), filtered-to-zero ("No results for these filters" + Clear). |
| UX-TBL-10 | **Export:** "Export" in the overflow menu (requires `data.export`); large exports show a job toast and later a notification. Exported files omit cost columns without `view_cost`. |

---

## 7. Forms (PRD §11.8)

| ID | Requirement |
|---|---|
| UX-FRM-01 | **Labels** above fields, always visible; required marker "*" explained once per form; helper text below in `ink.64`. Fields are grouped under section headings, single column for ≤ 6 fields, otherwise two columns at ≥ 1280 px. |
| UX-FRM-02 | **Field states:** default 1 px `ink.48` border; hover `ink.100` border; focus 2 px `ink.100` border + focus ring (UX-A11Y-04); error 2 px `ink.100` border + ! icon + message; read-only = no border, `ink.04` background, with a lock icon for locked attributes (e.g., ITEM_ATTRIBUTE_LOCKED); disabled `ink.38`. |
| UX-FRM-03 | **Line-item entry:** an editable grid supporting keyboard-only operation: Tab across cells, Enter adds a line, item lookup by code/name/barcode, Delete removes a draft line with undo. Per-line validation messages appear inline below the row. A totals block sits right-aligned under the grid. |
| UX-FRM-04 | **Server-calculated fields** (price, discount limits, tax, totals) are read-only, display a "calculated" glyph (∑) with a tooltip, and refresh after server validation. If the server recalculates differently, the changed cells are outlined (2 px) and a notice requires re-confirmation (FR-SAL-02). |
| UX-FRM-05 | **Tax display:** each line shows tax code, version effective date and method/rate on demand (expandable line detail). The totals block lists tax per code (DPP, rate, amount). Posted documents show "Tax snapshot as posted", and no recalculate action exists. Invoices and prints carry the non-certification footer (§9B). |
| UX-FRM-06 | **Unsaved-changes guard:** navigating away or switching context with dirty state prompts "Discard changes?" (secondary) vs "Keep editing" (primary). |
| UX-FRM-07 | **Date fields:** the document date picker disables dates after today for stock documents (BR-INV-11) and dates on or before the period lock (with a tooltip explaining why). A pre-validation warning appears when the chosen date would trip the back-dating guard (VAL-05c), showing the earliest acceptable date and a "Use this date" action. |
| UX-FRM-08 | **Lookups:** type-ahead with code + name + key attribute (e.g., UoM, available qty when relevant), keyboard navigable; inactive or not-enabled records are not offered. Scanned barcodes resolve instantly. |
| UX-FRM-09 | **Identifiers and masked fields:** NPWP (16), legacy NPWP (15), NIK (16) and NITKU (22) are separate inputs with format hints and grouped display; inline validation messages name the expected digit count. RESTRICTED fields are masked by default (`••••••1234`), and a "Reveal" action requires `restricted_data.reveal` and is audited. |
| UX-FRM-10 | **Attachments:** a drop zone plus file picker in the Attachments tab; list with name, size, uploader, time. Removal is allowed only on non-posted documents. |

---

## 8. Detail pages (PRD §11.4)

| ID | Requirement |
|---|---|
| UX-DET-01 | **Document page:** page header (UX-LAY-04) → summary fields in a 2–4 column definition grid → lines table → right-aligned totals (subtotal, discount, tax per code, total) → tabs. The posted state shows "Posted at" (timestamp) and "Document date" separately. |
| UX-DET-02 | **Tabs:** Activity · Approvals · Attachments · Audit history · Related documents. Revision documents (PO) add a Revisions tab with a field diff (old → new as strikethrough/plain text; no colored diff). |
| UX-DET-03 | **Activity and audit history:** a reverse-chronological timeline with actor, action, time (absolute), reason and a redacted diff. CONFIDENTIAL values are shown only with permission, otherwise "changed". Support-session actions are labelled "via support session #id". |
| UX-DET-04 | **Stock card:** per item × warehouse: date, posted at, document, movement type, in, out, running balance; filters by bin/date. No cost columns unless `view_cost`. |
| UX-DET-05 | **Valuation card and cost trace** (`view_cost`): per item × company rows with sequence, document date, posted at, document, qty, unit cost, value, Q/V/AVG after. Each row expands to show the VAL-13 record: before state, cost source (with a link), rounding residual and after state. Reversals and their originals are linked both ways. |
| UX-DET-06 | **Related documents panel:** the chain PR → PO → receipts → supplier invoices → payments/notes; SO → shipments → invoices → payments → returns → credit notes. Each item shows number, status indicator and amount; out-of-scope items appear as "1 related document outside your access" without details. |

---

## 9. Approval interfaces (PRD §11.4, BR-APR)

| ID | Requirement |
|---|---|
| UX-APR-01 | **Approval inbox:** a dedicated list (Operations › Approvals) with document type, number, requester, amount, tier/level ("Level 2 of 3"), age and due indicator; filters by type and company. The count also appears in the notifications bell. |
| UX-APR-02 | **Approval panel** on the document page: a vertical stepper of levels. Each step shows role, status (pending ○ / approved ● / rejected ✕), actor, time and comment. The current level is marked with a 2 px left rule. The policy version is shown as metadata. |
| UX-APR-03 | **Decision actions:** "Approve" (primary) and "Reject" (secondary, requires a reason). An optional comment is available on approve. A decision is confirmed via a toast with the next state ("Sent to Level 3: Tenant Owner"). |
| UX-APR-04 | **SoD and authorization messages:** when the user cannot decide (requester, already approved a prior level, lost permission), the actions are replaced by a neutral notice explaining why (e.g., "You approved Level 1, so another person must approve this level."). The same applies to second-person confirmations (bank details, duplicate payments, Path P approvals). |
| UX-APR-05 | **Policy display:** the approval matrix editor (Administration) is a table per document type: tiers (from–to amounts) × levels (role selects, max 3), with validation inline (overlap, > 3 levels). Read-only view for CM. |
| UX-APR-06 | **Handheld approvals:** the inbox and decision panel are usable at 360 px with the same rules. Amounts and lines can be viewed in a stacked layout. |

---

## 10. Modals and confirmations

| ID | Requirement |
|---|---|
| UX-MOD-01 | **Modal anatomy:** white surface, 1 px `ink.100` border (light) / overlay elevation, title 16/24 600, body, actions right-aligned (primary right-most). Width 480 px (confirm) or 720 px (form). The backdrop is black at 40% opacity, never blurred glass. |
| UX-MOD-02 | **Destructive confirmations** (cancel, reverse, void, disable, short-close, remove): title with explicit verb and object ("Reverse receipt GR-2026-000123?"), a consequence list ("Stock of 6 X will be removed at original cost 100,000"), ! icon, primary action labelled with the verb. **No red**: emphasis by wording, icon and a 2 px border on the dialog. |
| UX-MOD-03 | **Typed confirmation** for tenant-level and high-impact actions (suspend tenant, unlock period backwards, support write mode approval, Path P approval): the user types the tenant code or document number to enable the action. |
| UX-MOD-04 | **Reason capture:** the reason code select (where defined) plus a free-text reason (≥ 5 chars) are mandatory for actions per SD-11, with inline validation. |
| UX-MOD-05 | **Focus management:** focus moves into the dialog on open, is trapped while open, Esc closes non-destructive dialogs, and focus returns to the trigger on close. |
| UX-MOD-06 | **Drawer:** right-side 480–640 px for filters, quick views and line details; same tokens; does not replace full pages for editing documents. |

---

## 11. Status indicators (PRD §11.6)

### UX-STS-01 · Status classes
| Class | Statuses | Visual |
|---|---|---|
| Not started | DRAFT | Dashed 1 px outline, `ink.64` text, ○ dashed glyph |
| Waiting / in progress | PENDING_APPROVAL, IN_PROGRESS, IN_TRANSIT, PARTIALLY_RECEIVED, PARTIALLY_SHIPPED, PARTIALLY_PAID, PARTIALLY_APPLIED, BACKORDERED, REQUESTED, VERIFIED | Solid 1 px `ink.100` outline, black text, ◐ |
| Done | APPROVED, POSTED, COMPLETED, RECEIVED, SHIPPED, PAID, APPLIED, CLOSED, CONFIRMED, ACTIVE, RE-ENROLLED | **Solid black fill, white text**, ● (white) |
| Stopped | REJECTED, CANCELLED, REVERSED, VOID, EXPIRED, REVOKED, SUSPENDED, INACTIVE, DISABLED | Solid 1 px outline, black text, ✕ |
| Attention | OVERDUE, BELOW_REORDER, MISMATCH, ON_HOLD, LOCKED | 2 px `ink.100` outline, **bold** text, ! |

The pill is 20 px high, with 2 px radius, 12/16 600 UPPERCASE text, 8 px horizontal padding and a 12 px glyph.

| ID | Requirement |
|---|---|
| UX-STS-02 | **Placement:** right of the document number in page headers; a dedicated "Status" column in tables; in the approval stepper per level. Always the same position on the same screen type. |
| UX-STS-03 | **Localization:** labels translated (APPROVED / DISETUJUI, PENDING APPROVAL / MENUNGGU PERSETUJUAN, POSTED / DIPOSTING, CANCELLED / DIBATALKAN…), with the same class and glyph in both languages; the pill grows in width and never truncates. |
| UX-STS-04 | **In tables:** status pills plus optional secondary text (e.g., "Level 2/3"). Sorting and filtering by status are available. |
| UX-STS-05 | **Partial progress:** quantity progress uses a monochrome bar (black fill on `ink.12` track, 4 px high) with text "6 / 10 received". It is never colored. Used for PO receipt, SO shipment, transfer receipt and invoice payment. |

---

## 12. Validation and feedback (PRD §11.6)

| ID | Requirement |
|---|---|
| UX-FDB-01 | **Field errors:** a message below the field in body-weight `ink.100` with a ! glyph, naming the problem and the fix in the user's language ("Enter 16 digits for NPWP"). `aria-invalid` and `aria-describedby` set. |
| UX-FDB-02 | **Error summary:** after a failed submit, a bordered (2 px) summary at the top of the form lists each error as a link to its field; focus moves to the summary. |
| UX-FDB-03 | **Blocking business errors** (e.g., `VALUATION_SEQUENCE_VIOLATION`, `INSUFFICIENT_STOCK`, `OVER_RECEIPT`, `REVERSAL_NOT_SAFE`, `OPNAME_FREEZE_ACTIVE`, `TENANT_SUSPENDED`): a rule-violation panel under the page header with ! icon, a plain-language explanation, structured facts (e.g., Item · Latest posted date · Source document · Earliest acceptable date) and next-step actions ("Use 14 Dec 2026", "Create purchase return instead"). The panel never reveals out-of-scope content beyond what the rule requires. |
| UX-FDB-04 | **Warnings needing a decision** (credit limit WARN, probable duplicate, invoice mismatch): a bordered notice block with ! icon, the facts, and explicit choices ("Submit for approval", "Cancel"). "Post anyway" appears only for users holding the override permission, and otherwise explains who can. |
| UX-FDB-05 | **Success:** a toast (bottom-left, black surface, white text, ✓) with specific text ("PO-2026-000231 approved"), auto-dismissed after 5 s and pausable on hover; also announced to screen readers. |
| UX-FDB-06 | **Empty and loading states:** see UX-TBL-09. Page-level loading shows the skeleton in the final layout (no spinners covering content); actions in progress show an inline progress label on the button ("Posting…") and disable double submission. |
| UX-FDB-07 | **Background jobs** (imports, exports, tenant export): a job panel listing status (QUEUED / IN_PROGRESS / COMPLETED / FAILED as status pills), progress text, result link or validation report; notification on completion. |

---

## 13. Responsive behavior (PRD §11.4)

| ID | Requirement |
|---|---|
| UX-RSP-01 | **Breakpoints:** handheld 360–767, tablet 768–1279, desktop 1280–1919, wide ≥ 1920. Verified at 360 / 768 / 1280 / 1920. |
| UX-RSP-02 | **Desktop (optimal ≥ 1280; usable ≥ 1024):** full sidebar, two-column forms, full tables. |
| UX-RSP-03 | **Tablet:** sidebar collapses to the icon rail (black), forms single column, tables keep the frozen key column and allow horizontal scroll. |
| UX-RSP-04 | **Handheld task screens** (receive, pick, count, bin move, approvals): the sidebar becomes a black top-left menu sheet; there is a single task per screen, large touch targets (≥ 44 px), a scan input always focused (keyboard wedge), quantity steppers, a sticky bottom action bar (black primary), and identical validations and errors. |
| UX-RSP-05 | **Table collapse:** below 768 px, lists render as stacked rows (key line: number + status; second line: counterparty + amount/qty; third: date). There is no horizontal scrolling of unframed tables. |

---

## 14. Accessibility (PRD §11.11)

| ID | Requirement |
|---|---|
| UX-A11Y-01 | Target **WCAG 2.2 Level AA** for all screens, emails and printable documents. |
| UX-A11Y-02 | Contrast per UX-TOK-03 (text ≥ 4.5:1, large ≥ 3:1, non-text ≥ 3:1), in both themes. |
| UX-A11Y-03 | Full keyboard operability: logical tab order, skip-to-content link, shortcuts documented (e.g., `/` search, `g a` approvals), no keyboard traps outside modals. |
| UX-A11Y-04 | Visible focus on every interactive element: 2 px `ink.100` outline with 2 px offset (white in dark mode). It is never removed and never a colored glow. |
| UX-A11Y-05 | Semantics: tables with header associations and captions; landmarks (nav, main, banner); dialogs with `role="dialog"` and labelled titles; live regions for toasts and async results. |
| UX-A11Y-06 | **No meaning by color** (satisfied by construction): status, errors, selection, chart series and progress use text, shape, pattern or weight. Target size ≥ 24 × 24 px (44 px on handheld task screens). |
| UX-A11Y-07 | The page `lang` attribute follows the active UI language (`en` / `id`). Numbers and dates are read correctly by screen readers (formatted strings, not images). |

---

## 15. Theme rules (PRD §11.3)

| ID | Requirement |
|---|---|
| UX-THM-01 | **Light theme is the default** for all users and all new sessions until the user chooses otherwise. |
| UX-THM-02 | **Dark theme** is a strict token inversion per UX-TOK-02. No new values, no accent, no colored focus, no tinted surfaces (e.g., no "midnight blue"). |
| UX-THM-03 | Theme is a per-user preference (user menu); it does not affect exports, prints or emails, which are always light/monochrome. |
| UX-THM-04 | **Prohibited in every theme:** colored accents, gradients, neon/glow, colored shadows, glassmorphism/blur backdrops, decorative illustrations, colored badges, rainbow/pastel charts, emoji status, generic AI-dashboard templates. |

---

## 16. Charts (PRD §11.9)

| ID | Requirement |
|---|---|
| UX-CHT-01 | **Marks:** black, white with black outline, or black patterns only; gridlines `ink.12`; axes `ink.64` labels, `ink.100` baseline. |
| UX-CHT-02 | **Series encoding:** bars use fill patterns in order: solid black · diagonal hatch (45°, 1.5 px lines, 6 px spacing) · dot grid · outline only. Lines use styles in order: solid · dashed (6/4) · dotted (2/3) · dash-dot, each with distinct markers (● ■ ▲ ◆, filled black or outline). |
| UX-CHT-03 | **Max 4 series** per chart; beyond that, use small multiples or a table. |
| UX-CHT-04 | **Chart types:** bar (vertical/horizontal), line, stacked bar (≤ 3 segments, patterned), and table. No pie/donut, 3D, radar or gauge charts in the MVP. |
| UX-CHT-05 | **Labels:** direct labels at line ends or on bars when space allows; a legend always present for multi-series, positioned top-left in reading order; mandatory axis titles with units ("Value (Rp juta)"); tabular numerals; no animation beyond ≤ 200 ms. |
| UX-CHT-06 | **Accessibility alternative:** a "View as table" toggle on every chart, plus a text summary of the main insight for screen readers. |

---

## 17. Localization in the UI (L10N)

| ID | Requirement |
|---|---|
| UX-L10N-01 | All UI strings, statuses, validation messages, emails and print labels come from EN/ID resources; no hard-coded text in components. |
| UX-L10N-02 | Layouts tolerate **+30% text length** (Bahasa Indonesia): buttons grow, labels wrap to two lines, status pills widen; no clipping. |
| UX-L10N-03 | Numbers, currency and dates use the **active company locale**, independent of UI language (R-09). IDR has 0 decimals by default. |
| UX-L10N-04 | The language switch in the top bar and profile applies immediately without losing form state. |

---

## 18. Security-related UI

| ID | Requirement |
|---|---|
| UX-SEC-01 | **Sign-in, MFA and recovery screens:** a single centered column (max 400 px) on white with the "STOCKWISE" wordmark in black. Steps: password → TOTP → (recovery code link) → forced re-enrollment where required. Messages never reveal whether an email exists. |
| UX-SEC-02 | **Recovery codes display:** codes shown once in a monospace grid inside a bordered block with Download, Print and Copy actions. The user must tick "I have stored these codes" to continue. The codes are never retrievable later. |
| UX-SEC-03 | **MFA reset admin screens:** for Path T (Administration › Users › Reset MFA), an eligibility check result is shown first. Ineligible subjects show a neutral notice: "This user can access other organizations or holds an administrative role. MFA reset must be handled by platform support." For Path P (platform console), a request form with verification fields (method, reference; no file upload) and an approval queue for the second operator, with the initiator's own requests shown as "awaiting another operator". |
| UX-SEC-04 | **Tenant suspended banner:** a full-width black bar under the top bar with white text: "This organization is suspended. Data is read-only." Export is linked for TO/TA. All write actions are hidden or disabled with an explanation. |
| UX-SEC-05 | **Support session banner:** a full-width bar with 2 px border: "Support session #id · read-only · ends 14:30 WIB" visible to the platform admin during the session. Tenant Owners see active sessions in Administration with Revoke. |
| UX-SEC-06 | **Masked data reveal:** an eye-outline icon button "Reveal" next to masked values for permitted users. Revealed values re-mask after 30 s or on navigation, and each reveal is audited. |
| UX-SEC-07 | **Tenant switcher:** in the context switcher, tenants listed by name and code. Switching shows a full-page transition state; the previous tenant's data is never visible during the transition. |

---

## 19. Print and documents
- Printable documents (PO, packing list, invoice, credit/debit note, statement) are A4 portrait, black on white, in Inter.
- They carry the company legal block, tax identity (NPWP / NITKU from snapshot), document number and dates (document date + posted at), a lines table and a totals block with tax per code.
- Invoices and notes carry the footer: "Generated by STOCKWISE (portfolio implementation). Not certified tax-compliance software."
- No logos in color, no watermarks, no background tints. *(Traceability: UX-DET-01, UX-FRM-05.)*

---

## 20. Screen inventory (patterns per module)
| Module | Key screens | Patterns |
|---|---|---|
| Organization | Companies, branches, BUs, warehouses, bins, tax locations, settings, approval matrix | TBL, FRM, APR-05, MOD-03 |
| Master data | Items, UoM, tax rules, price lists, reference data, imports | TBL, FRM, FDB-07 |
| Inventory | Balances, stock card, valuation card, issues, adjustments, opname, opening stock | TBL, DET-04/05, FRM-03/07, RSP-04 |
| Warehouse | Receipts, transfers, bin moves, pick lists, packing, shipments | FRM-03, RSP-04, STS-05 |
| Purchasing | PR, PO (revisions), supplier invoices, purchase returns | DET, APR, FRM-05 |
| Sales | SO, backorders, sales returns | FRM-04, STS-05, APR |
| Finance | Invoices, payments + allocation, notes, refunds, write-offs, period lock, statements | FRM-03, DET-06, MOD-02/03 |
| Reports | Catalog, report views, dashboards | DSH, TBL-07/10, CHT |
| Administration | Users, invitations, roles, MFA reset, support sessions, audit search | TBL, SEC-03/05, DET-03 |
| Platform console | Tenants, suspension, Path P queue, platform audit | TBL, MOD-03, SEC-03 |

---

## 21. Design-system verification checklist (gate for every phase; PRD §11.10)

| ID | Check | Method |
|---|---|---|
| UX-CHK-01 | Only #FFFFFF/#000000 and the opacity tokens appear in shipped CSS/tokens | Automated style lint on the built CSS + token file; any other color value fails the build |
| UX-CHK-02 | Every status shows a text label and follows the class treatment (UX-STS-01) | Component tests + visual review |
| UX-CHK-03 | Text ≥ 4.5:1, large ≥ 3:1, boundaries/meaningful icons ≥ 3:1 in both themes | Automated contrast audit |
| UX-CHK-04 | Full keyboard operability and visible focus on every interactive element | Manual keyboard walkthrough + automated a11y scan |
| UX-CHK-05 | Shell, page header, table, form, filter and modal patterns match §4–§10 | Design review against component library |
| UX-CHK-06 | No gradients, glows, colored shadows, blur backdrops, illustrations or glassmorphism | Style lint (gradient/filter/backdrop-filter rules) + review |
| UX-CHK-07 | Charts follow §16 (patterns, ≤ 4 series, table alternative) | Chart component tests |
| UX-CHK-08 | Layout verified at 360 / 768 / 1280 / 1920 px | Visual regression snapshots |
| UX-CHK-09 | Verified in **EN and ID** with no truncated labels | Visual regression in both languages |
| UX-CHK-10 | Dark theme (if enabled) is a strict inversion with no new values | Token diff check |
| UX-CHK-11 | Sidebar is black with white text; selected item is a white block with black text (D-15) | Visual regression |
| UX-CHK-12 | Permission-dependent UI hides unauthorized actions and cost data; server tests confirm denial independently | UI tests + 05 boundary tests |

A screen or component that fails any check is not done.
