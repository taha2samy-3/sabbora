# 0036: Lightweight design system, page layout, and board toolbar

- **Status:** Accepted
- **Date:** 2026-12-17
- **Phase:** P1 (UI), implemented in PR #3

## Context
Every page was being styled from scratch with raw Tailwind classes:
- Inconsistent buttons: black on the dashboard, purple on the board.
- Inconsistent page heading sizes and container widths.
- Emojis (📁 👥 🔗 ✏️) used in place of icons.
- Menus stayed open until clicking the same trigger again.
- The Share dialog was an unstructured stack of controls: two different buttons labeled "Share", a separate "Inherited" section, and "Who has access" tucked away as a tiny link.

## Decision
- **`apps/web/src/app/ui.tsx` is the design system:**
  - `button(variant, size)`: `primary`, `secondary`, `ghost`, and `danger`.
  - `inputClass` and `selectClass`: native `<select>` with a single custom chevron (`.ui-select`).
  - `Avatar`: initials with a deterministic color per name; groups show a people icon.
  - `Badge`, `Page` (`wide` or `narrow` width), `PageHeader`, and `EmptyState`.
  - Menu classes: `menuPanel`, `menuItem`, and `menuTrigger`.
  - Every new page should use these primitives instead of inventing ad-hoc colors or sizes.
- **Color tokens in `globals.css`:** `brand` (`#6965db`, matching Excalidraw's accent so the dashboard and board feel cohesive), `surface` for cards, menus, dialogs, and bars, and `stone` for neutrals.
- **Icons from `lucide-react`:** bundled into the app so air-gapped deployments remain unaffected ([ADR 0022](0022-self-hosted-editor-assets.md)).
- **Header:** the active page is indicated with an underline. Name, role, Sign out, and Account live in the avatar menu.
- **`<details>` menus:** work without JavaScript, and `MenuCloser` dismisses them on outside click or Escape.
- **Share dialog:**
  - Header with a ✕ close button.
  - **Invite** row (renamed from "Share" to avoid confusion with the board's Share button).
  - Single **People with access** list: entries coming from a space or folder show "Inherited from …" inline.
  - **General access** with an icon and a sentence explaining who can open the board.
  - **Share link** in its own section.
  - Footer with "Copy board link", "Who has access", and "Done".
  - The dialog intercepts Escape and keyboard input before it reaches Excalidraw, since the board listens globally (`handleKeyboardGlobally`).
- **Board toolbar:**
  - Back button and breadcrumb (`My boards › folders`, or "Shared with me" when the board is accessed via a share without space access).
  - Inline-editable title: Enter saves, Escape reverts.
  - Save status icon and avatars of active collaborators.
  - **Notes** moved out of the canvas corner to sit next to **Share**.
  - Excalidraw's built-in in-canvas collaborator avatar row is hidden since it duplicates the toolbar.
- **Large boards** open zoomed out to fit (`fitToViewport`), never zooming a small board above 100%.
- **E2E tests:** rely on accessible names, `aria-label`s, and `data-testid`s rather than visual styling. Visual refactors must preserve them, and intentional label changes (like "Invite") must update the corresponding test.

## Alternatives
- **shadcn/ui:** full Radix-based component library. Our UI surface is still small, and the Radix version bundled with Excalidraw is older (peer dependency warnings with React 19). We can revisit it if we need complex comboboxes or menus.
- **`dark:` on every element:** see [ADR 0037](0037-dark-mode.md).

## Consequences
- All pages share a consistent look and feel, and updates happen in one place.
- `ui.tsx` is the standard; legacy ad-hoc classes in older views (such as `notes-panel`) remain and will be migrated over time.
- Fixed a label in the smoke test (`My boards` instead of `Personal space`).
