# Docs

| File | Topic | Status |
|---|---|---|
| [../PLAN.md](../PLAN.md) | Overall plan, tech stack, and phases | Draft |
| [specs/00-rich-blocks.md](specs/00-rich-blocks.md) | **Shared foundation:** how any source-authored content (Markdown, Mermaid, PlantUML...) is stored, rendered, and edited on the canvas | Draft |
| [specs/01-markdown.md](specs/01-markdown.md) | Markdown and GitHub Flavored Markdown (GFM): options, syntax, editor, and export | Draft |
| [specs/02-links.md](specs/02-links.md) | Links: to boards, frames, elements, headings, people, and GitHub/Jira, with backlinks and permissions | Draft |
| [specs/03-diagrams.md](specs/03-diagrams.md) | Diagrams as code: Mermaid, Graphviz, PlantUML, D2, Math, Vega-Lite, and more | Draft |
| [specs/04-auth-idp-spaces.md](specs/04-auth-idp-spaces.md) | IdP sign-in (OIDC), Root user, Personal and Shared Spaces, Groups, sharing, and permissions (view / comment / edit) | Draft |
| [specs/05-docker-compose.md](specs/05-docker-compose.md) | Docker Compose deployment: services, profiles, Keycloak for dev, TLS, backups, and upgrades | Draft |

## Reading Order
1. **Platform** (foundation): `04-auth-idp-spaces`, then `05-docker-compose`.
2. **Editor features:** `00-rich-blocks` first (the next 3 specs build on it), followed by `01`, `02`, and `03` depending on what you are working on.

## Glossary
- **Scene / Board:** A single drawing (Excalidraw file).
- **Element:** Any item on a scene (rectangle, text, image, arrow...).
- **Frame:** An Excalidraw element that groups elements inside it (like a slide or section).
- **Rich Block:** An element that stores source text (Markdown or diagram code) and renders as SVG. Details in `00-rich-blocks`.
- **Engine:** The library that turns source text into SVG (markdown, mermaid, graphviz...).
- **Hotspot:** A clickable region inside a Rich Block (link, checkbox, mention).
- **IdP:** The company's Identity Provider (Entra ID, Okta, Keycloak...), integrated via OIDC.
- **Space:** A container holding folders and boards. Two kinds: **Personal** (one per user) and **Shared** (for a team).
- **Group:** A set of users, either synced from the IdP 🔗 or created inside the app (Local). Groups are the primary unit for sharing and permissions.
- **Root:** A single local account for initial setup and emergencies, not for daily use.

- [CHANGELOG.md](CHANGELOG.md): Log of what has been built and what remains

## Plans

| Plan | What | Status |
|---|---|---|
| [plans/0001-sidebar-like-excalidraw.md](plans/0001-sidebar-like-excalidraw.md) | One sidebar like Excalidraw: Search, Library with search, Notes, Comments, Presentation, sticky notes | In progress |
| [plans/0002-v1-master-roadmap.md](plans/0002-v1-master-roadmap.md) | Sabbora v1.0 master roadmap & whiteboard improvement plan (Phases A–E, RFCs, migrations `0009`–`0012`) | In progress |
| [plans/0003-docs-canvas-book-mode.md](plans/0003-docs-canvas-book-mode.md) | v2 complete plan: Engineering Docs + Canvas + Book Mode + Obsidian 2025–2026 features (Properties, Bases, Graph, Tags, Arabic search, PDF++, RAG, Git Sync) | In progress |
| [plans/0004-review-pr8-23-defects.md](plans/0004-review-pr8-23-defects.md) | Review of PRs #8–#23: defects by track (drawing quality, folder delete, security, data integrity, perf) | Open |
