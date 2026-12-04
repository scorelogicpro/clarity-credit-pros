/**
 * SMTP email delivery — server-side only (DEPLOY.md Step 3).
 *
 * Raw SMTP over Node's built-in `net` / `tls` modules — no
 * dependency, the same precedent as the Anthropic client (plain
 * fetch, no SDK). Mirrors the Growth OS adapter
 * (~/workspace/credit-enforcement/phase-1/growth_os/smtp_provider.py):
 * port 465 is implicit TLS, 587 is STARTTLS, any other port is
 * STARTTLS only when SMTP_STARTTLS=1 and otherwise refused; 15s
 * timeout; AUTH LOGIN; multipart text+html; Message-ID;
 * List-Unsubscribe; transient failures retry (max 3 attempts),
 * permanent failures fail immediately.
 *
 * Rules:
 * - The password comes only from `process.env.SMTP_PASSWORD`, read
 *   at call time, server-side only. It is never returned, never
 *   logged, and never appears in any error message, diagnostic, or
 *   API response. Error messages carry SMTP codes only — never a
 *   message body and never the password.
 * - The gate runs first: without SMTP_HOST + SMTP_USER +
 *   SMTP_PASSWORD the send refuses with PROVIDER_NOT_CONFIGURED.
 * - CAN-SPAM footer (15 U.S.C. § 7704(a)(5)): every email must
 *   carry the sender's valid physical postal address. The address
 *   comes only from `process.env.COMPANY_POSTAL_ADDRESS` — the
 *   verified Score Logic Pro LLC postal address, supplied by the
 *   owner and never invented. While it is empty, `sendEmail`
 *   refuses every send server-side with MISSING_FOOTER_ADDRESS
 *   (the block lives in the send path, never in UI copy alone),
 *   and no email goes out without the footer appended.
 * - Success is evidenced ONLY by the server's 250 acceptance of the
 *   DATA payload. Anything else is a typed failure.
 * - Tests inject a fake connector via `__setSmtpConnectorForTests`;
 *   no test ever opens a real socket and no real credential ever
 *   appears in a test.
 */

import { renderEmailLayout } from "@/lib/email/template";
import { randomUUID } from "crypto";
import * as net from "net";
import * as tls from "tls";

/** Per-operation socket timeout, mirroring the Growth OS adapter. */
export const SMTP_TIMEOUT_MS = 15_000;
/** Total attempts for a transient failure (initial try + retries). */
export const SMTP_MAX_ATTEMPTS = 3;
/** Client domain used for EHLO and for Message-ID. */
export const SMTP_CLIENT_DOMAIN = "claritycreditpros.com";

export interface SmtpConfig {
  host: string;
  /** Null when SMTP_PORT is set but is not a number. */
  port: number | null;
  user: string;
  /** Read at call time; never logged or returned. */
  password: string | null;
  from: string;
  starttls: boolean;
}

export interface SmtpError {
  code: string;
  /** True when a later retry could succeed. */
  transient: boolean;
  /** Safe to surface: codes only, never the password or body. */
  message: string;
}

export type SmtpSendResult =
  | {
      ok: true;
      /** The server's 250 acceptance line, e.g. "250 2.0.0 Ok". */
      providerResponse: string;
    }
  | {
      ok: false;
      error: SmtpError;
    };

export function getSmtpConfig(): SmtpConfig {
  const env = process.env;
  let port: number | null = 465;
  const rawPort = env.SMTP_PORT;
  if (rawPort !== undefined && rawPort.length > 0) {
    const parsed = Number.parseInt(rawPort, 10);
    port = Number.isNaN(parsed) ? null : parsed;
  }
  const user = env.SMTP_USER ?? "";
  return {
    host: env.SMTP_HOST ?? "",
    port,
    user,
    password: env.SMTP_PASSWORD && env.SMTP_PASSWORD.length > 0 ? env.SMTP_PASSWORD : null,
    // FROM defaults to the login user when SMTP_FROM is unset.
    from: env.SMTP_FROM && env.SMTP_FROM.length > 0 ? env.SMTP_FROM : user,
    starttls: (env.SMTP_STARTTLS ?? "").trim() === "1",
  };
}

/** True only when host, user, and password are all present. */
export function isSmtpConfigured(): boolean {
  const config = getSmtpConfig();
  return config.host.length > 0 && config.user.length > 0 && config.password !== null;
}

/**
 * CAN-SPAM physical postal address (15 U.S.C. § 7704(a)(5)).
 *
 * The verified Score Logic Pro LLC postal address, supplied by the
 * owner in `COMPANY_POSTAL_ADDRESS` (Render env var slot — see
 * render.yaml and DEPLOY.md Step 3). Null while unset: the address
 * is never invented, and no email is sent while it is null (see
 * sendEmail's MISSING_FOOTER_ADDRESS refusal). The value is the
 * address as supplied — it is printed in the footer verbatim.
 */
export function getEmailFooterAddress(): string | null {
  const raw = process.env.COMPANY_POSTAL_ADDRESS;
  if (!raw) return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** The CAN-SPAM footer appended to every email body (text form). */
export function emailFooterText(): string | null {
  const address = getEmailFooterAddress();
  if (!address) return null;
  return `\n\n—\nClarity Credit Pros — Score Logic Pro LLC\n${address}\nTo stop non-essential emails, unsubscribe in Consents & Settings.`;
}

/** The CAN-SPAM footer appended to every email body (HTML form). */
export function emailFooterHtml(): string | null {
  const address = getEmailFooterAddress();
  if (!address) return null;
  const escaped = address
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\n/g, "<br>");
  return `<hr><p>Clarity Credit Pros — Score Logic Pro LLC<br>${escaped}</p><p>To stop non-essential emails, unsubscribe in Consents &amp; Settings.</p>`;
}

export type SmtpHealthState = "NOT_CONFIGURED" | "CONFIGURED_UNVERIFIED";

export interface SmtpHealth {
  state: SmtpHealthState;
  /** Env vars still missing for the info@ mailbox (SMTP_PASSWORD is the password slot). */
  missing: string[];
  /** True when the CAN-SPAM postal address is on file. */
  footerAddressOnFile: boolean;
  note: string;
}

/**
 * SMTP health check — the info@ mailbox (info@claritycreditpros.com
 * via Namecheap Private Email). Reports NOT_CONFIGURED until
 * SMTP_HOST + SMTP_USER + SMTP_PASSWORD are all set; it never
 * claims a live send (CONFIGURED_UNVERIFIED until a real 250
 * acceptance is observed). The password value is never returned.
 */
export function smtpHealthCheck(): SmtpHealth {
  const config = getSmtpConfig();
  const missing: string[] = [];
  if (config.host.length === 0) missing.push("SMTP_HOST");
  if (config.user.length === 0) missing.push("SMTP_USER");
  if (config.password === null) missing.push("SMTP_PASSWORD");
  const footerAddressOnFile = getEmailFooterAddress() !== null;
  if (missing.length > 0) {
    return {
      state: "NOT_CONFIGURED",
      missing,
      footerAddressOnFile,
      note: `Info@ mailbox not configured — missing ${missing.join(", ")}. Paste the mailbox password into the SMTP_PASSWORD slot in Render (dashboard only, never in the repo). Email attempts are recorded, never sent.`,
    };
  }
  return {
    state: "CONFIGURED_UNVERIFIED",
    missing: [],
    footerAddressOnFile,
    note: footerAddressOnFile
      ? "SMTP credentials are set (host + user + password). CONFIGURED_UNVERIFIED — no live send has been verified from this process. CAN-SPAM postal address is on file."
      : "SMTP credentials are set (host + user + password). CONFIGURED_UNVERIFIED — no live send has been verified from this process. CAN-SPAM postal address is NOT on file (COMPANY_POSTAL_ADDRESS unset), so sends are refused with MISSING_FOOTER_ADDRESS until the owner supplies the verified postal address.",
  };
}

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export function validEmail(address: string | undefined | null): boolean {
  return Boolean(address) && EMAIL_RE.test((address ?? "").trim());
}

/**
 * One SMTP connection: line-oriented reads plus raw writes, with a
 * STARTTLS upgrade. The real implementation wraps net/tls sockets;
 * tests inject a scripted fake through the same interface.
 */
export interface SmtpConnection {
  /** Read one reply line (without CRLF). Rejects on timeout/close. */
  readLine(): Promise<string>;
  /** Write one line (CRLF appended). */
  writeLine(line: string): Promise<void>;
  /** Write raw bytes (no CRLF appended). */
  writeRaw(data: string): Promise<void>;
  /** Upgrade this connection to TLS (after a 220 to STARTTLS). */
  startTls(): Promise<void>;
  /** Close the connection (best effort). */
  close(): void;
}

export type SmtpConnector = (
  host: string,
  port: number,
  implicitTls: boolean,
  timeoutMs: number,
) => Promise<SmtpConnection>;

/** While true, sendEmail returns PROVIDER_NOT_CONFIGURED without
 *  touching the network. Fixture builders set this while seeding
 *  synthetic data, mirroring suspendAnthropicCalls(): synthetic runs
 *  must never send a real email. */
let sendsSuspended = false;

export function suspendSmtpSends(): void {
  sendsSuspended = true;
}

export function resumeSmtpSends(): void {
  sendsSuspended = false;
}

export function areSmtpSendsSuspended(): boolean {
  return sendsSuspended;
}

let testConnector: SmtpConnector | null = null;

export function __setSmtpConnectorForTests(connector: SmtpConnector | null): void {
  testConnector = connector;
}

export function __resetSmtpForTests(): void {
  testConnector = null;
  sendsSuspended = false;
}

interface SmtpReply {
  code: number;
  /** Full reply text (all lines, joined). */
  text: string;
}

function isTransientCode(code: number): boolean {
  return code >= 400 && code < 500;
}

function classifyReply(code: number, what: string): SmtpError {
  return {
    code: "SMTP_DELIVERY_FAILED",
    transient: isTransientCode(code),
    message: `SMTP server refused ${what} (${code}).`,
  };
}

function authFailed(): SmtpSendResult {
  return {
    ok: false,
    error: {
      code: "SMTP_AUTH_FAILED",
      transient: false,
      message: "SMTP authentication failed (535). Check SMTP_USER / SMTP_PASSWORD.",
    },
  };
}

/** Read one reply, consuming continuation lines (`250-...` then `250 ...`). */
async function readReply(conn: SmtpConnection): Promise<SmtpReply> {
  const lines: string[] = [];
  for (;;) {
    const line = await conn.readLine();
    lines.push(line);
    const match = /^(\d{3})([ -])(.*)$/.exec(line);
    if (!match) {
      // A line that is not a reply line: treat the reply as failed
      // with a 0 code so the caller classifies it as permanent.
      return { code: 0, text: lines.join(" ") };
    }
    if (match[2] === " ") {
      return { code: Number(match[1]), text: lines.join(" ") };
    }
    // match[2] === "-": continuation line, keep reading.
  }
}

function buildMessage(from: string, to: string, subject: string, textBody: string, htmlBody: string, unsubscribeUrl?: string): string {
  const boundary = `----=_Part_${randomUUID().replace(/-/g, "")}`;
  const messageId = `<${randomUUID().replace(/-/g, "")}@${SMTP_CLIENT_DOMAIN}>`;
  const headers = [
    `From: Clarity Credit Pros <${from}>`,
    `To: ${to}`,
    `Subject: ${subject}`,
    `Message-ID: ${messageId}`,
    ...(unsubscribeUrl && /^https:\/\/[^\s<>]+$/.test(unsubscribeUrl)
      ? [`List-Unsubscribe: <${unsubscribeUrl}>, <mailto:${from}?subject=Unsubscribe>`, "List-Unsubscribe-Post: List-Unsubscribe=One-Click"]
      : [`List-Unsubscribe: <mailto:${from}?subject=Unsubscribe>`]),
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "",
  ];
  // SMTP DATA lines are CRLF-terminated; normalize caller bodies
  // first so a bare LF never reaches the wire and dot-stuffing
  // (which splits on CRLF) sees every body line.
  const crlf = (s: string): string => s.replace(/\r\n/g, "\n").replace(/\n/g, "\r\n");
  const parts = [
    `--${boundary}`,
    `Content-Type: text/plain; charset="utf-8"`,
    "Content-Transfer-Encoding: 7bit",
    "",
    crlf(textBody),
    `--${boundary}`,
    `Content-Type: text/html; charset="utf-8"`,
    "Content-Transfer-Encoding: 7bit",
    "",
    crlf(htmlBody),
    `--${boundary}--`,
    "",
  ];
  return [...headers, ...parts].join("\r\n");
}

/** Dot-stuffing: a line starting with "." gets an extra "." in DATA. */
function dotStuff(data: string): string {
  return data
    .split("\r\n")
    .map((line) => (line.startsWith(".") ? `.${line}` : line))
    .join("\r\n");
}

/**
 * One attempt: connect, EHLO (+ HELO fallback), STARTTLS where
 * required, AUTH LOGIN, MAIL FROM / RCPT TO / DATA. Returns the
 * typed result; never throws.
 */
async function attemptSend(
  config: Required<Pick<SmtpConfig, "host" | "user" | "from">> & { port: number; password: string; starttls: boolean },
  to: string,
  subject: string,
  textBody: string,
  htmlBody: string,
  connector: SmtpConnector,
  timeoutMs: number,
  unsubscribeUrl?: string,
): Promise<SmtpSendResult> {
  const implicitTls = config.port === 465;
  if (!implicitTls && config.port !== 587 && !config.starttls) {
    return {
      ok: false,
      error: {
        code: "SMTP_DELIVERY_FAILED",
        transient: false,
        message:
          `Refused plain SMTP on port ${config.port} without STARTTLS ` +
          "(set SMTP_STARTTLS=1 or use port 465/587).",
      },
    };
  }
  let conn: SmtpConnection | null = null;
  try {
    conn = await connector(config.host, config.port, implicitTls, timeoutMs);
    const greeting = await readReply(conn);
    if (greeting.code !== 220) {
      return { ok: false, error: classifyReply(greeting.code, "the connection") };
    }
    const ehlo = async (): Promise<SmtpReply> => {
      await conn!.writeLine(`EHLO ${SMTP_CLIENT_DOMAIN}`);
      const reply = await readReply(conn!);
      if (reply.code === 250) return reply;
      await conn!.writeLine(`HELO ${SMTP_CLIENT_DOMAIN}`);
      return readReply(conn!);
    };
    const hello = await ehlo();
    if (hello.code !== 250) {
      return { ok: false, error: classifyReply(hello.code, "EHLO") };
    }
    if (!implicitTls && (config.port === 587 || config.starttls)) {
      await conn.writeLine("STARTTLS");
      const tlsReply = await readReply(conn);
      if (tlsReply.code !== 220) {
        return { ok: false, error: classifyReply(tlsReply.code, "STARTTLS") };
      }
      await conn.startTls();
      const hello2 = await ehlo();
      if (hello2.code !== 250) {
        return { ok: false, error: classifyReply(hello2.code, "EHLO after STARTTLS") };
      }
    }
    await conn.writeLine("AUTH LOGIN");
    const authChallenge = await readReply(conn);
    if (authChallenge.code === 535) {
      return authFailed();
    }
    if (authChallenge.code !== 334) {
      return { ok: false, error: classifyReply(authChallenge.code, "AUTH LOGIN") };
    }
    await conn.writeLine(Buffer.from(config.user, "utf8").toString("base64"));
    const userChallenge = await readReply(conn);
    if (userChallenge.code === 535) {
      return authFailed();
    }
    if (userChallenge.code !== 334) {
      return { ok: false, error: classifyReply(userChallenge.code, "AUTH LOGIN username") };
    }
    await conn.writeLine(Buffer.from(config.password, "utf8").toString("base64"));
    const authResult = await readReply(conn);
    if (authResult.code === 535) {
      return authFailed();
    }
    if (authResult.code !== 235) {
      return { ok: false, error: classifyReply(authResult.code, "AUTH LOGIN password") };
    }
    await conn.writeLine(`MAIL FROM:<${config.from}>`);
    const mailFrom = await readReply(conn);
    if (mailFrom.code !== 250) {
      return { ok: false, error: classifyReply(mailFrom.code, "MAIL FROM") };
    }
    await conn.writeLine(`RCPT TO:<${to}>`);
    const rcpt = await readReply(conn);
    if (rcpt.code !== 250 && rcpt.code !== 251) {
      return {
        ok: false,
        error: {
          code: "SMTP_DELIVERY_FAILED",
          transient: isTransientCode(rcpt.code),
          message: "SMTP server refused the recipient(s).",
        },
      };
    }
    await conn.writeLine("DATA");
    const dataReply = await readReply(conn);
    if (dataReply.code !== 354) {
      return { ok: false, error: classifyReply(dataReply.code, "DATA") };
    }
    const message = buildMessage(config.from, to, subject, textBody, htmlBody, unsubscribeUrl);
    // Dot-stuffing is applied exactly once, here, to the whole
    // message: any line starting with "." gets one extra dot so the
    // DATA terminator (a lone "." line) can never appear early.
    await conn.writeRaw(`${dotStuff(message)}\r\n.\r\n`);
    const accepted = await readReply(conn);
    if (accepted.code !== 250) {
      return { ok: false, error: classifyReply(accepted.code, "the message") };
    }
    return { ok: true, providerResponse: accepted.text };
  } catch (err) {
    if (err instanceof Error && (err.message === "SMTP_TIMEOUT" || err.name === "SMTP_TIMEOUT")) {
      return { ok: false, error: { code: "SMTP_TIMEOUT", transient: true, message: "SMTP connection timed out." } };
    }
    if (err instanceof Error && err.message.startsWith("SMTP_TLS:")) {
      return { ok: false, error: { code: "SMTP_DELIVERY_FAILED", transient: false, message: "SMTP TLS negotiation failed." } };
    }
    if (err instanceof Error && err.message.startsWith("SMTP_CONNECT:")) {
      return { ok: false, error: { code: "SMTP_DELIVERY_FAILED", transient: true, message: "Could not reach the SMTP server." } };
    }
    return { ok: false, error: { code: "SMTP_DELIVERY_FAILED", transient: false, message: "SMTP send failed." } };
  } finally {
    if (conn) {
      try {
        await conn.writeLine("QUIT");
      } catch {
        // Best effort: the send already settled.
      }
      conn.close();
    }
  }
}

/**
 * Send one email. Returns `{ ok: true, providerResponse }` ONLY on
 * SMTP 250 acceptance of the DATA payload; otherwise a typed failure.
 * Transient failures are retried (max SMTP_MAX_ATTEMPTS attempts);
 * permanent failures return immediately. Never throws. The password
 * never appears in any returned value.
 */
export async function sendEmail(
  input: {
    to: string;
    subject: string;
    textBody: string;
    htmlBody: string;
    /** Essential account/legal notice: the footer omits the unsubscribe line. */
    essential?: boolean;
    /** Absolute https one-click unsubscribe URL (RFC 8058 header). */
    unsubscribeUrl?: string;
  },
  options?: { timeoutMs?: number; connector?: SmtpConnector },
): Promise<SmtpSendResult> {
  if (sendsSuspended) {
    return {
      ok: false,
      error: {
        code: "PROVIDER_NOT_CONFIGURED",
        transient: false,
        message: "Email sends are suspended while synthetic fixture data is seeding.",
      },
    };
  }
  const to = (input.to ?? "").trim();
  if (!validEmail(to)) {
    return {
      ok: false,
      error: {
        code: "INVALID_RECIPIENT",
        transient: false,
        message: "Recipient address is missing or malformed.",
      },
    };
  }
  const config = getSmtpConfig();
  if (!config.password) {
    return {
      ok: false,
      error: {
        code: "PROVIDER_NOT_CONFIGURED",
        transient: false,
        message:
          "No email provider is configured. This send was gated and approved, but not delivered. " +
          "Status: Awaiting Integration.",
      },
    };
  }
  if (config.host.length === 0 || config.user.length === 0) {
    return {
      ok: false,
      error: {
        code: "PROVIDER_NOT_CONFIGURED",
        transient: false,
        message: "SMTP_HOST and SMTP_USER must be set alongside SMTP_PASSWORD.",
      },
    };
  }
  if (config.port === null) {
    return {
      ok: false,
      error: { code: "SMTP_DELIVERY_FAILED", transient: false, message: "SMTP_PORT is not a number." },
    };
  }
  // CAN-SPAM footer block (15 U.S.C. § 7704(a)(5)) — server-side,
  // in the send path, never UI-only: while no verified physical
  // postal address is on file (COMPANY_POSTAL_ADDRESS), no email
  // is sent at all. The address comes from the owner; it is never
  // invented here.
  const footerText = emailFooterText();
  const footerHtml = emailFooterHtml();
  if (!footerText || !footerHtml) {
    return {
      ok: false,
      error: {
        code: "MISSING_FOOTER_ADDRESS",
        transient: false,
        message:
          "No physical postal address is on file (COMPANY_POSTAL_ADDRESS is unset), so this email was not sent. " +
          "CAN-SPAM (15 U.S.C. § 7704(a)(5)) requires a valid physical postal address in every email. " +
          "The owner must supply the verified Score Logic Pro LLC postal address; no address is invented.",
      },
    };
  }
  const timeoutMs = options?.timeoutMs ?? SMTP_TIMEOUT_MS;
  const connector = options?.connector ?? testConnector ?? realConnector;
  let last: SmtpSendResult = {
    ok: false,
    error: { code: "SMTP_DELIVERY_FAILED", transient: false, message: "SMTP send failed." },
  };
  for (let attempt = 1; attempt <= SMTP_MAX_ATTEMPTS; attempt += 1) {
    last = await attemptSend(
      { host: config.host, port: config.port, user: config.user, password: config.password, from: config.from, starttls: config.starttls },
      to,
      input.subject,
      // The CAN-SPAM footer rides on every email body, appended
      // here in the send path so no caller can send without it. The
      // HTML body is wrapped in the branded layout (lib/email/template),
      // whose footer carries the same postal address and notice.
      `${input.textBody}${footerText}`,
      renderEmailLayout(input.htmlBody, {
        subject: input.subject,
        postalAddress: getEmailFooterAddress() ?? "",
        showUnsubscribe: input.essential !== true,
      }),
      connector,
      timeoutMs,
      input.essential === true ? undefined : input.unsubscribeUrl,
    );
    if (last.ok) return last;
    if (!last.error.transient) return last;
    // Transient: retry until the attempt budget is spent.
  }
  return last;
}

// ---------------------------------------------------------------------------
// Real transport: Node net/tls sockets, line-oriented.
// ---------------------------------------------------------------------------

class NodeSmtpConnection implements SmtpConnection {
  private socket: net.Socket | tls.TLSSocket;
  private buf = "";
  private queued: string[] = [];
  private waiters: Array<{ resolve: (line: string) => void; reject: (err: Error) => void }> = [];
  private ended = false;
  private endError: Error | null = null;
  private readonly host: string;
  private timeoutMs: number;

  constructor(socket: net.Socket | tls.TLSSocket, host: string, timeoutMs: number) {
    this.socket = socket;
    this.host = host;
    this.timeoutMs = timeoutMs;
    this.attach();
  }

  private attach(): void {
    this.socket.setEncoding("utf8");
    this.socket.on("data", (chunk: string) => {
      this.buf += chunk;
      let idx: number;
      while ((idx = this.buf.indexOf("\n")) >= 0) {
        const raw = this.buf.slice(0, idx);
        this.buf = this.buf.slice(idx + 1);
        const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
        const waiter = this.waiters.shift();
        if (waiter) waiter.resolve(line);
        else this.queued.push(line);
      }
    });
    this.socket.on("error", (err: Error) => this.failAll(err));
    this.socket.on("close", () => {
      if (!this.ended) this.failAll(new Error("SMTP connection closed by the server."));
    });
  }

  private failAll(err: Error): void {
    if (this.ended) return;
    this.ended = true;
    this.endError = err;
    for (const waiter of this.waiters.splice(0)) waiter.reject(err);
  }

  readLine(): Promise<string> {
    if (this.queued.length > 0) return Promise.resolve(this.queued.shift()!);
    if (this.ended) return Promise.reject(this.endError ?? new Error("SMTP connection closed."));
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        const index = this.waiters.findIndex((w) => w.resolve === resolve);
        if (index >= 0) this.waiters.splice(index, 1);
        reject(Object.assign(new Error("SMTP connection timed out."), { name: "SMTP_TIMEOUT" }));
      }, this.timeoutMs);
      this.waiters.push({
        resolve: (line: string) => {
          clearTimeout(timer);
          resolve(line);
        },
        reject: (err: Error) => {
          clearTimeout(timer);
          reject(err);
        },
      });
    });
  }

  writeLine(line: string): Promise<void> {
    return this.writeRaw(`${line}\r\n`);
  }

  writeRaw(data: string): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      if (this.ended) {
        reject(this.endError ?? new Error("SMTP connection closed."));
        return;
      }
      this.socket.write(data, (err?: Error | null) => {
        if (err) reject(err);
        else resolve();
      });
    });
  }

  async startTls(): Promise<void> {
    const old = this.socket;
    old.removeAllListeners("data");
    old.removeAllListeners("error");
    old.removeAllListeners("close");
    const secure = tls.connect({ socket: old as net.Socket, servername: this.host });
    await new Promise<void>((resolve, reject) => {
      const onError = (err: Error): void => {
        reject(Object.assign(new Error(`SMTP_TLS: ${err.message}`), { name: "SMTP_TLS" }));
      };
      secure.once("secureConnect", () => {
        secure.removeListener("error", onError);
        resolve();
      });
      secure.once("error", onError);
    });
    this.socket = secure;
    this.attach();
  }

  close(): void {
    try {
      this.socket.destroy();
    } catch {
      // Best effort.
    }
  }
}

async function realConnector(host: string, port: number, implicitTls: boolean, timeoutMs: number): Promise<SmtpConnection> {
  const socket = await new Promise<net.Socket | tls.TLSSocket>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(Object.assign(new Error("SMTP connection timed out."), { name: "SMTP_TIMEOUT" }));
    }, timeoutMs);
    const done = (err?: Error, sock?: net.Socket | tls.TLSSocket): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err || !sock) reject(err ?? new Error("SMTP connection failed."));
      else resolve(sock);
    };
    if (implicitTls) {
      const secure = tls.connect({ host, port, servername: host });
      secure.once("secureConnect", () => done(undefined, secure));
      secure.once("error", (err: Error) => done(Object.assign(new Error(`SMTP_CONNECT: ${err.message}`), { name: "SMTP_CONNECT" })));
    } else {
      const plain = net.connect({ host, port });
      plain.once("connect", () => done(undefined, plain));
      plain.once("error", (err: Error) => done(Object.assign(new Error(`SMTP_CONNECT: ${err.message}`), { name: "SMTP_CONNECT" })));
    }
  });
  const conn = new NodeSmtpConnection(socket, host, timeoutMs);
  return conn;
}
