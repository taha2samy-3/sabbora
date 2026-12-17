# 0024: Connection points as a layer over Excalidraw (customData), not a fork

- **Status:** Accepted
- **Date:** 2026-12-16

## Context
Requirement: when bringing an arrow near a shape, connection points appear on its sides, and the arrow snaps to a point and stays attached when the shape moves.

Excalidraw 0.18.1 (latest release) only binds an arrow to a shape, not to a fixed point on it:
- **Standard arrow:** its endpoint is computed from its direction toward the shape, so it slides along the edge whenever the other endpoint moves.
- **Elbow arrow:** is the only one that snaps to edge midpoints, and it does so without showing any points.

## Decision
We built a layer inside the app ([connection-points.tsx](../../apps/web/src/app/s/[sceneId]/connection-points.tsx)), with the geometry math in [connectors.ts](../../apps/web/src/lib/connectors.ts) covered by unit tests:
- **When points appear:** when the arrow or line tool is active, or while dragging an arrow endpoint. Four points appear at the edge midpoints (rotating with the shape if rotated), plus a point at each endpoint of nearby lines and arrows so lines can connect to lines.
- **Snapping:** if an arrow endpoint is dropped within 16px of a point, it snaps directly onto the visible shape edge (including rounded diamonds). If that endpoint has an arrowhead, it stops 2 units outside the edge so the arrowhead does not overlap the stroke.
- **Storage:** the binding is stored on the arrow in `customData.connect = {start?, end?: {id, at:[fx,fy]} or {id, end:"start"|"end"}}`, so it is persisted with the board.
- **When the shape changes:** if it is moved, resized, or rotated, the endpoint follows its point. This update is recorded with `CaptureUpdateAction.NEVER` since it is a consequence of another edit and not a standalone undo step.
- **Detaching:** dragging the endpoint away detaches the arrow. If the shape is deleted, the arrow remains in place unbound.
- **Elbow arrows:** left untouched, as Excalidraw handles them natively.

## Consequences
- This layer is part of the app, so exporting an `.excalidraw` file and opening it on excalidraw.com preserves the arrows but not their fixed-point pinning.
- If Excalidraw ships native fixed-point binding for all arrows, we can migrate the data to it and remove this layer.
