import { describe, expect, it } from "vitest";
import { DOC_TEMPLATES, getDocTemplate } from "./doc-templates.ts";

describe("doc templates", () => {
  it("exposes expected engineering templates with properties", () => {
    const ids = DOC_TEMPLATES.map((t) => t.id);
    expect(ids).toEqual(["blank", "adr", "rfc", "postmortem", "runbook", "chapter"]);
    expect(getDocTemplate("adr").properties.type).toBe("adr");
    expect(getDocTemplate("adr").properties.status).toBe("draft");
    expect(getDocTemplate("runbook").properties.status).toBe("accepted");
  });

  it("falls back to blank for unknown template ids", () => {
    expect(getDocTemplate("nonexistent").id).toBe("blank");
    expect(getDocTemplate(null).id).toBe("blank");
    expect(getDocTemplate(undefined).id).toBe("blank");
  });
});
