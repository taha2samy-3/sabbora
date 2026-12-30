import net from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import {
  encodeHeader,
  formatMimeEmail,
  isSafeAddress,
  parseMailbox,
  sendSmtpMail,
  smtpConfig,
} from "./smtp-notify.ts";

describe("smtp mime formatter", () => {
  it("keeps headers on one line (no CRLF injection) and encodes non-ASCII subjects", () => {
    const raw = formatMimeEmail({
      from: "noreply@sabbora.localhost",
      to: "bob@sabbora.localhost",
      subject: "Mentioned\r\nBcc: evil@example.com",
      body: "Hi Bob\nCheck the doc",
    });
    expect(raw).toContain("Subject: Mentioned Bcc: evil@example.com");
    expect(raw).not.toContain("\r\nBcc:");
    expect(raw).toContain("Content-Type: text/plain; charset=utf-8");
    expect(raw).toContain("Content-Transfer-Encoding: base64");
    expect(encodeHeader("طه ذكرك")).toMatch(/^=\?UTF-8\?B\?.+\?=$/);
    expect(Buffer.from(encodeHeader("طه ذكرك").slice(10, -2), "base64").toString()).toBe("طه ذكرك");
  });

  it("refuses addresses that could smuggle SMTP commands", () => {
    expect(isSafeAddress("bob@corp.example")).toBe(true);
    expect(isSafeAddress("bob@corp.example>\r\nRCPT TO:<evil@x")).toBe(false);
    expect(isSafeAddress("no-at-sign")).toBe(false);
  });
});

describe("smtp config", () => {
  it("reads SMTP_HOST first, then SMTP_URL (what .env.example sets)", () => {
    expect(smtpConfig({})).toBeNull();
    expect(smtpConfig({ SMTP_URL: "smtp://127.0.0.1:1025" })).toEqual({
      host: "127.0.0.1",
      port: 1025,
      secure: false,
      user: undefined,
      password: undefined,
    });
    expect(smtpConfig({ SMTP_URL: "smtps://bot%40corp:p%40ss@mail.corp" })).toEqual({
      host: "mail.corp",
      port: 465,
      secure: true,
      user: "bot@corp",
      password: "p@ss",
    });
    expect(smtpConfig({ SMTP_HOST: "relay", SMTP_PORT: 25, SMTP_URL: "smtp://x" })?.host).toBe(
      "relay",
    );
    expect(smtpConfig({ SMTP_URL: "http://nope" })).toBeNull();
  });

  it("accepts a From with a display name", () => {
    expect(parseMailbox("Sabbora <no-reply@sabbora.localhost>")).toEqual({
      name: "Sabbora",
      address: "no-reply@sabbora.localhost",
    });
    expect(parseMailbox("a@b.c")).toEqual({ name: "", address: "a@b.c" });
    const raw = formatMimeEmail({
      from: "Sabbora <no-reply@sabbora.localhost>",
      to: "bob@x.y",
      subject: "s",
      body: "b",
    });
    expect(raw).toContain("From: Sabbora <no-reply@sabbora.localhost>");
  });
});

describe("sendSmtpMail", () => {
  let server: net.Server | null = null;
  afterEach(() => server?.close());

  /** a tiny SMTP server: replies from `script` by command, multi-line EHLO */
  const fakeSmtp = (rcptReply: string) =>
    new Promise<{ port: number; got: string[] }>((resolve) => {
      const got: string[] = [];
      const srv = net.createServer((sock) => {
        sock.on("error", () => {}); // the client may hang up mid-reply
        sock.write("220 fake ready\r\n");
        let data = false;
        let buf = "";
        sock.on("data", (chunk) => {
          buf += chunk.toString();
          let nl = buf.indexOf("\r\n");
          while (nl >= 0) {
            const line = buf.slice(0, nl);
            buf = buf.slice(nl + 2);
            got.push(line);
            if (data) {
              if (line === ".") {
                data = false;
                sock.write("250 queued\r\n");
              }
            } else if (line.startsWith("EHLO"))
              sock.write("250-fake\r\n250-SIZE 1000\r\n250 OK\r\n");
            else if (line.startsWith("MAIL")) sock.write("250 OK\r\n");
            else if (line.startsWith("RCPT")) sock.write(`${rcptReply}\r\n`);
            else if (line === "DATA") {
              data = true;
              sock.write("354 go\r\n");
            } else if (line === "QUIT") sock.end("221 bye\r\n");
            nl = buf.indexOf("\r\n");
          }
        });
      });
      server = srv;
      srv.listen(0, "127.0.0.1", () => {
        resolve({ port: (srv.address() as net.AddressInfo).port, got });
      });
    });

  const mail = (port: number) => ({
    host: "127.0.0.1",
    port,
    from: "Sabbora <noreply@sabbora.localhost>",
    to: "bob@sabbora.localhost",
    subject: "Hi",
    body: "Body",
    timeoutMs: 3000,
  });

  it("delivers through a full SMTP dialogue", async () => {
    const { port, got } = await fakeSmtp("250 OK");
    expect(await sendSmtpMail(mail(port))).toBe(true);
    expect(got).toContain("DATA");
    expect(got).toContain("RCPT TO:<bob@sabbora.localhost>");
    expect(got).toContain("MAIL FROM:<noreply@sabbora.localhost>");
  });

  it("reports failure when the server refuses the recipient", async () => {
    const { port, got } = await fakeSmtp("550 no such user");
    expect(await sendSmtpMail(mail(port))).toBe(false);
    expect(got).not.toContain("DATA");
  });

  it("never sends a password without TLS", async () => {
    expect(await sendSmtpMail({ ...mail(1), user: "u", password: "p" })).toBe(false);
  });
});
