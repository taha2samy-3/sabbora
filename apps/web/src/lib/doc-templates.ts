// Built-in engineering Doc templates that populate YAML/DB properties (ADR 0045 / Phase 4A).

export type DocTemplateId = "blank" | "adr" | "rfc" | "postmortem" | "runbook" | "chapter";

export type DocTemplate = {
  id: DocTemplateId;
  name: string;
  description: string;
  defaultTitle: string;
  properties: Record<string, string | string[]>;
  body: string;
};

const TODAY = () => new Date().toISOString().slice(0, 10);

export const DOC_TEMPLATES: DocTemplate[] = [
  {
    id: "blank",
    name: "Blank doc",
    description: "Empty Markdown page with Arabic RTL and slash commands.",
    defaultTitle: "Untitled doc",
    properties: { status: "draft", tags: [] },
    body: "# Untitled doc\n\nStart writing here. Type `/` for headings, callouts, Mermaid, PlantUML, or board embeds.\n",
  },
  {
    id: "adr",
    name: "ADR (Decision Record)",
    description: "Context, decision, alternatives, and consequences.",
    defaultTitle: "ADR: Decision Title",
    properties: { type: "adr", status: "draft", tags: ["adr", "architecture"] },
    body: `# ADR: Decision Title

- **Date:** ${TODAY()}
- **Status:** Draft
- **Deciders:** @team

## Context

What problem are we solving, and what constraints apply?

## Decision

What option did we choose, and why?

## Alternatives Considered

| Option | Pros | Cons |
|---|---|---|
| Option A | | |
| Option B | | |

## Consequences

- **Positive:**
- **Trade-offs / Risks:**
- **Follow-up:**
`,
  },
  {
    id: "rfc",
    name: "Technical RFC",
    description: "Structured proposal with architecture diagram slot.",
    defaultTitle: "RFC: Proposal Title",
    properties: { type: "rfc", status: "draft", tags: ["rfc", "design"] },
    body: `# RFC: Proposal Title

> [!NOTE]
> Share this doc with reviewers and use \`@name\` to notify stakeholders.

## Problem Statement

Describe the current bottleneck or missing capability.

## Goals & Non-Goals

### Goals
- [ ]

### Non-Goals
-

## Proposed Architecture

\`\`\`mermaid
flowchart LR
  Client --> Gateway --> Service --> DB[(Postgres)]
\`\`\`

## Security & Operations Impact

- Auth / permissions:
- Observability / alerts:
- Rollback plan:

## Open Questions

1.
`,
  },
  {
    id: "postmortem",
    name: "Incident Postmortem",
    description: "Blameless timeline, root cause, and action items.",
    defaultTitle: "Postmortem: Incident Summary",
    properties: { type: "postmortem", status: "draft", tags: ["incident", "postmortem"] },
    body: `# Postmortem: Incident Summary

- **Severity:** SEV-2
- **Duration:**
- **Customer Impact:**

## Timeline (UTC)

| Time | Event |
|---|---|
| HH:MM | Alert fired |
| HH:MM | Mitigation applied |
| HH:MM | Resolved |

## Root Cause

Explain the exact mechanism that triggered the failure.

## What Went Well / Poorly

- **Went well:**
- **Went poorly:**
- **Where we got lucky:**

## Action Items

- [ ] Prevent recurrence (Owner: , Due: )
- [ ] Improve detection / alert (Owner: , Due: )
`,
  },
  {
    id: "runbook",
    name: "SRE Runbook",
    description: "Alert triage, diagnostics, mitigation, and escalation.",
    defaultTitle: "Runbook: Alert Name",
    properties: { type: "runbook", status: "accepted", tags: ["runbook", "ops"] },
    body: `# Runbook: Alert Name

> [!WARNING]
> Check the production context before running destructive commands.

## Symptoms & Impact

What alert triggers this runbook, and what do users see?

## Quick Diagnosis

\`\`\`bash
# Replace with service-specific checks
kubectl get pods -n production
\`\`\`

## Mitigation Steps

1.
2.
3.

## Escalation

- Primary on-call:
- Backup / service owner:
`,
  },
  {
    id: "chapter",
    name: "Book Chapter",
    description: "Narrative technical chapter for Book Mode guides.",
    defaultTitle: "Chapter Title",
    properties: { type: "chapter", status: "draft", tags: ["book"] },
    body: `# Chapter Title

Introduce the concept clearly before diving into diagrams and code.

## How It Works

Walk through the mechanism step by step.

> [!TIP]
> Embed a live canvas with \`![[board:SCENE_ID]]\` to pair this chapter with a whiteboard.

## Key Takeaways

-
-
`,
  },
];

export function getDocTemplate(id?: string | null): DocTemplate {
  return DOC_TEMPLATES.find((t) => t.id === id) ?? (DOC_TEMPLATES[0] as DocTemplate);
}
