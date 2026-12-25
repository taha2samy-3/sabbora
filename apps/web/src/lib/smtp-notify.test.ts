import { describe, expect, it } from "vitest";
import { formatMimeEmail } from "./smtp-notify.ts";

describe("smtp mime formatter", () => {
  it("formats UTF-8 email headers safely without CRLF injection", () => {
    const raw = formatMimeEmail({
      from: "noreply@sabbora.localhost",
      to: "bob@sabbora.localhost",
      subject: "Mentioned\r\nBcc: evil@example.com",
      body: "Hi Bob\nCheck the doc",
    });
    expect(raw).toContain("Subject: Mentioned  Bcc: evil@example.com");
    expect(raw).not.toContain("\r\nBcc:");
    expect(raw).toContain("Content-Type: text/plain; charset=utf-8");
  });
});
