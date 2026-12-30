# 0052: Interactive graph settings and indexed search

- **Status:** Accepted
- **Date:** 2026-12-31
- **Plan:** [plan 0004](../plans/0004-review-pr8-23-defects.md) (E1)

## Context

**Graph.** `/graph` drew a fixed layout. Nodes could not be dragged, and the spacing could not be changed. In Obsidian you can drag nodes apart and tune the layout from a settings panel (Filters, Groups, Display, Forces). Users asked for the same.

**Search.** Search (plan 0004, E1) matches text in three ways, joined by `OR`:

- `to_tsvector(...) @@`
- `ILIKE` on the raw text
- `ILIKE` on a normalised expression written inline in the query

Only the first had an index, so every search read the whole `scene_search_index` and `comments` tables. The SQL normalisation also did not match the JS one: JS removes Latin accents, SQL did not, so `cafe` never found `café`.

## Decisions

### 1. A small force simulation in `graph-core`, no new dependency

`lib/graph-core.ts` gains a force simulation in the style of d3-force, written as pure functions:

- `createForceSim`, `stepForceSim`, `settleForceSim`, `reheatForceSim`, `setSimRadii`.

**Forces:**
- Repel: falls off as 1/d.
- Links: springs that pull each link toward the link distance.
- Center: gravity toward the middle.
- Collision: keeps a gap between circles, based on each node's radius.

**Settings:** `repel`, `linkDistance`, `linkForce`, `center`, `nodeSize`. `normalizeForces` clamps every value to its limits.

**Cost:**
- Repel compares every pair of nodes. The graph is capped at `GRAPH_MAX_NODES = 500`, so that is fine.
- The first layout runs before the first paint, limited to about 30 M pair steps.
- On load the graph is already still and fitted to the view (`fitViewBox`). It moves only while you drag a node, change a setting, or press **Animate**.

We did not add d3-force: about 30 KB for features we do not need.

### 2. Dragging

- Pressing a node pins it, and it follows the pointer. The simulation stays warm (`alphaTarget = 0.3`), so linked nodes follow.
- On release the node is unpinned, as in Obsidian.
- Pointer capture starts only once the pointer has moved 3 px. A plain click still reaches the node and opens the details card.
- Double-click opens the note. Ctrl/Cmd-click opens it in a new tab.

### 3. Graph settings panel, saved per browser

The panel has the same four sections as Obsidian:

| Section | Settings |
|---|---|
| Filters | Tags as nodes (`withTagNodes`), Orphans only |
| Groups | Colour groups by query (`#tag` matches nested tags, `kind:`, `status:`, or title text). The first matching group wins. |
| Display | Arrows, Text fade threshold (`labelOpacity`), Node size, Link thickness, Animate |
| Forces | Center, Repel, Link force, Link distance |

The settings are saved in `localStorage` under the keys `sabbora.graph.forces`, `sabbora.graph.display` and `sabbora.graph.groups`. They are read back through the `normalize*` functions, so a bad stored value cannot break the page.

They are a viewing preference, not shared data, so they are not stored on the server.

### 4. Every part of the search predicate has an index (migration `0014`)

- `pg_trgm` is enabled. It ships with `postgres:17` and is a trusted extension, so the database owner can enable it without superuser rights.
- `sab_search_norm(text)` is an `IMMUTABLE` SQL function that does exactly what `normalizeSearchText` does in JS:
  - `normalize(NFD)`
  - remove Latin accents, Arabic tashkeel, dagger alef and tatweel
  - map `أإآٱ` to `ا`, `ة` to `ه`, `ى` to `ي`
- New GIN indexes:
  - `scene_search_index`: trigram indexes on `content` and on `sab_search_norm(content)`.
  - `comments`: a `tsvector` index on `body`, plus trigram indexes on `body` and on `sab_search_norm(body)`.
- The query now calls `sab_search_norm(...)` instead of the inline expression. The planner then uses one `BitmapOr` across the three indexes: 5.8 ms on 50 k rows, measured on a throwaway `postgres:17-alpine`.

Ordering by relevance (`ts_rank`) is not done. Results come back in keyset order (`scene_id, item_key`), because access is checked page by page, and that pagination needs a stable order. A relevance order would mean ranking after the access check, which is separate work.

## Consequences

- A fresh install or upgrade runs `0014`. Creating the indexes briefly blocks writes to `scene_search_index` and `comments`. At today's sizes that takes seconds.
- A managed Postgres must allow `pg_trgm`. DigitalOcean, RDS and Cloud SQL all do.
- Searching `cafe` now finds `café`, as the JS normalisation already intended.
- The graph settings are per browser and are not synced across devices.
