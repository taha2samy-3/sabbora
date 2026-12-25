// Zero-dependency SMTP plaintext sender for Mailpit / internal relays + SIEM webhook helper (Phase 6).
import net from "node:net";

export function formatMimeEmail(opts: {
  from: string;
  to: string;
  subject: string;
  body: string;
}): string {
  const safeSubj = opts.subject.replace(/[\r\n]/g, " ");
  return [
    `From: <${opts.from}>`,
    `To: <${opts.to}>`,
    `Subject: ${safeSubj}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8",
    "",
    opts.body.replace(/\r?\n/g, "\r\n"),
    "",
  ].join("\r\n");
}

/** Lightweight best-effort SMTP delivery (works directly against Mailpit on port 1025). */
export async function sendSmtpMail(opts: {
  host: string;
  port: number;
  from: string;
  to: string;
  subject: string;
  body: string;
  timeoutMs?: number;
}): Promise<boolean> {
  if (!opts.host) return false;
  const cmds = [
    `EHLO sabbora.local\r\n`,
    `MAIL FROM:<${opts.from}>\r\n`,
    `RCPT TO:<${opts.to}>\r\n`,
    "DATA\r\n",
    `${formatMimeEmail(opts).replace(/^\./gm, "..")}\r\n.\r\n`,
    "QUIT\r\n",
  ];
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: opts.host, port: opts.port });
    let step = 0;
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(opts.timeoutMs ?? 4000, () => finish(false));
    socket.on("error", () => finish(false));
    socket.on("data", () => {
      if (step < cmds.length) {
        socket.write(cmds[step] as string);
        step++;
      } else {
        finish(true);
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
  cfg: { smtpHost?: string; smtpPort?: number; smtpFrom?: string; siemUrl?: string },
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
