// Zero-dependency SMTP sender for mention emails (Phase 6, plan 0004 D7) + SIEM webhook helper.
// A real SMTP dialogue: it reads every reply (multi-line ones too), checks its code, and reports
// failure when the server refuses (a 550 on RCPT used to be counted as "sent"). Optional implicit
// TLS (SMTP_SECURE, port 465) and AUTH PLAIN (only over TLS). Subjects are RFC 2047 encoded so
// Arabic names arrive intact.
import { randomUUID } from "node:crypto";
import net from "node:net";
import tls from "node:tls";

/** an address we can put in SMTP commands and headers: no CR/LF, no brackets, one @ */
export const isSafeAddress = (a: string) => /^[^\s<>@,;"]+@[^\s<>@,;"]+$/.test(a);

/** RFC 2047 encoded-word when the text is not plain ASCII */
export function encodeHeader(text: string): string {
  const clean = text.replace(/[\r\n]+/g, " ").trim();
  if (/^[\x20-\x7e]*$/.test(clean)) return clean;
  return `=?UTF-8?B?${Buffer.from(clean, "utf8").toString("base64")}?=`;
}

/** "Name <a@b>" or "a@b" → its parts */
export function parseMailbox(raw: string): { address: string; name: string } {
  const m = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(raw);
  if (m) return { name: (m[1] ?? "").trim(), address: (m[2] ?? "").trim() };
  return { name: "", address: raw.trim() };
}

/** Where to send mail from the env: SMTP_HOST/PORT/…, or else one SMTP_URL. Null = mail is off. */
export function smtpConfig(env: {
  SMTP_URL?: string;
  SMTP_HOST?: string;
  SMTP_PORT?: number;
  SMTP_SECURE?: boolean;
  SMTP_USER?: string;
  SMTP_PASSWORD?: string;
}): { host: string; port: number; secure: boolean; user?: string; password?: string } | null {
  if (env.SMTP_HOST)
    return {
      host: env.SMTP_HOST,
      port: env.SMTP_PORT ?? 1025,
      secure: Boolean(env.SMTP_SECURE),
      user: env.SMTP_USER || undefined,
      password: env.SMTP_PASSWORD || undefined,
    };
  if (!env.SMTP_URL) return null;
  try {
    const u = new URL(env.SMTP_URL);
    if (u.protocol !== "smtp:" && u.protocol !== "smtps:") return null;
    const secure = u.protocol === "smtps:";
    return {
      host: u.hostname,
      port: u.port ? Number(u.port) : secure ? 465 : 25,
      secure,
      user: u.username ? decodeURIComponent(u.username) : undefined,
      password: u.password ? decodeURIComponent(u.password) : undefined,
    };
  } catch {
    return null;
  }
}

export function formatMimeEmail(opts: {
  from: string;
  to: string;
  subject: string;
  body: string;
  date?: Date;
  messageId?: string;
}): string {
  const from = parseMailbox(opts.from);
  const domain = from.address.split("@")[1] ?? "sabbora.localhost";
  const body = Buffer.from(opts.body.replace(/\r?\n/g, "\r\n"), "utf8")
    .toString("base64")
    .replace(/.{1,76}/g, "$&\r\n");
  return [
    `From: ${from.name ? `${encodeHeader(from.name)} ` : ""}<${from.address}>`,
    `To: <${opts.to}>`,
    `Subject: ${encodeHeader(opts.subject)}`,
    `Date: ${(opts.date ?? new Date()).toUTCString()}`,
    `Message-ID: <${opts.messageId ?? randomUUID()}@${domain}>`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8",
    "Content-Transfer-Encoding: base64",
    "",
    body,
  ].join("\r\n");
}

export type SmtpOptions = {
  host: string;
  port: number;
  from: string;
  to: string;
  subject: string;
  body: string;
  secure?: boolean;
  user?: string;
  password?: string;
  timeoutMs?: number;
};

/** Send one email; true only when the server accepted the message (250 after DATA). */
export async function sendSmtpMail(opts: SmtpOptions): Promise<boolean> {
  const fromAddress = parseMailbox(opts.from).address;
  if (!opts.host || !isSafeAddress(fromAddress) || !isSafeAddress(opts.to)) return false;
  // never send a password over a plain connection
  if (opts.user && !opts.secure) return false;
  return new Promise((resolve) => {
    const socket = opts.secure
      ? tls.connect({ host: opts.host, port: opts.port, servername: opts.host })
      : net.createConnection({ host: opts.host, port: opts.port });
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(opts.timeoutMs ?? 8000, () => finish(false));
    socket.on("error", () => finish(false));
    socket.on("close", () => finish(false));

    // each step: what to send once the previous reply came, and the codes that reply may have
    const auth = opts.user
      ? Buffer.from(`\0${opts.user}\0${opts.password ?? ""}`).toString("base64")
      : null;
    const steps: { send: string | null; ok: number[] }[] = [
      { send: null, ok: [220] }, // greeting
      { send: "EHLO sabbora.local", ok: [250] },
      ...(auth ? [{ send: `AUTH PLAIN ${auth}`, ok: [235] }] : []),
      { send: `MAIL FROM:<${fromAddress}>`, ok: [250] },
      { send: `RCPT TO:<${opts.to}>`, ok: [250, 251] },
      { send: "DATA", ok: [354] },
      {
        send: `${formatMimeEmail(opts).replace(/^\./gm, "..")}\r\n.`,
        ok: [250],
      },
    ];
    let step = 0;
    let buf = "";
    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => {
      buf += chunk;
      for (;;) {
        const nl = buf.indexOf("\n");
        if (nl < 0) return;
        const line = buf.slice(0, nl).replace(/\r$/, "");
        buf = buf.slice(nl + 1);
        // "250-…" continues a multi-line reply; "250 …" ends it
        if (/^\d{3}-/.test(line)) continue;
        const code = Number(line.slice(0, 3));
        const expected = steps[step];
        if (!expected?.ok.includes(code)) {
          socket.write("QUIT\r\n");
          finish(false);
          return;
        }
        step++;
        if (step === steps.length) {
          socket.end("QUIT\r\n");
          finish(true);
          return;
        }
        socket.write(`${steps[step]?.send}\r\n`);
      }
    });
  });
}

/** Decoupled background job dispatcher (extractable to BullMQ / apps/worker without changing callers). */
export type WorkerJob =
  | { kind: "email.mention"; to: string; subject: string; body: string }
  | { kind: "audit.siem"; event: Record<string, unknown> };

export async function dispatchWorkerJob(
  job: WorkerJob,
  cfg: {
    smtpHost?: string;
    smtpPort?: number;
    smtpFrom?: string;
    smtpSecure?: boolean;
    smtpUser?: string;
    smtpPassword?: string;
    siemUrl?: string;
  },
): Promise<boolean> {
  if (job.kind === "email.mention") {
    if (!cfg.smtpHost) return false;
    return sendSmtpMail({
      host: cfg.smtpHost,
      port: cfg.smtpPort ?? 1025,
      from: cfg.smtpFrom ?? "noreply@sabbora.localhost",
      to: job.to,
      subject: job.subject,
      body: job.body,
      secure: cfg.smtpSecure,
      user: cfg.smtpUser || undefined,
      password: cfg.smtpPassword,
    });
  }
  if (job.kind === "audit.siem") {
    if (!cfg.siemUrl) return false;
    try {
      const res = await fetch(cfg.siemUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(job.event),
        signal: AbortSignal.timeout(4000),
      });
      return res.ok;
    } catch {
      return false;
    }
  }
  return false;
}
