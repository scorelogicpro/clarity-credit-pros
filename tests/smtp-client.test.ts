/**
 * SMTP client tests — DEPLOY.md Step 3 (email delivery).
 *
 * The raw SMTP client is tested against scripted fake connections
 * (never a real socket): the gate refuses without credentials, 250
 * acceptance is the only success evidence, AUTH LOGIN runs over
 * implicit TLS (465) and STARTTLS (587), transient failures retry
 * (max 3 attempts) while permanent failures return immediately, and
 * the password never appears in any returned object, diagnostic, or
 * error message. No test contains a real credential; the fake values
 * below are markers used only to prove they never leak.
 *
 * Run: npm test (this file is part of the suite).
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  __resetSmtpForTests,
  __setSmtpConnectorForTests,
  getEmailFooterAddress,
  sendEmail,
  smtpHealthCheck,
  type SmtpConnection,
  type SmtpConnector,
} from "@/lib/integrations/smtp-client";

// Fake credential markers — never real values; used only to prove
// the password never leaks into a returned object or error message.
const FAKE_HOST = "smtp.test.invalid";
const FAKE_USER = "info@test.invalid";
const FAKE_PASSWORD = "test-smtp-password-LEAK-CHECK-12345";
const FAKE_FROM = "info@test.invalid";
const FAKE_TO = "consumer@example.test";

const SMTP_ENV = ["SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASSWORD", "SMTP_FROM", "SMTP_STARTTLS", "COMPANY_POSTAL_ADDRESS"] as const;

// Fake postal address — a test marker only, never a real address.
// The footer gate requires SOME address on file; the value itself is
// never verified in tests (the owner supplies the real one).
const FAKE_POSTAL_ADDRESS = "1 Test Way, Testville, TS 00000";

function setSmtpEnv(overrides: Partial<Record<(typeof SMTP_ENV)[number], string>> = {}): void {
  process.env.SMTP_HOST = overrides.SMTP_HOST ?? FAKE_HOST;
  process.env.SMTP_PORT = overrides.SMTP_PORT ?? "465";
  process.env.SMTP_USER = overrides.SMTP_USER ?? FAKE_USER;
  process.env.SMTP_PASSWORD = overrides.SMTP_PASSWORD ?? FAKE_PASSWORD;
  process.env.SMTP_FROM = overrides.SMTP_FROM ?? FAKE_FROM;
  process.env.COMPANY_POSTAL_ADDRESS = overrides.COMPANY_POSTAL_ADDRESS ?? FAKE_POSTAL_ADDRESS;
  if (overrides.SMTP_STARTTLS !== undefined) process.env.SMTP_STARTTLS = overrides.SMTP_STARTTLS;
  else delete process.env.SMTP_STARTTLS;
}

class FakeConnection implements SmtpConnection {
  written: string[] = [];
  tlsUpgraded = false;
  closed = false;
  private replies: string[];

  constructor(replies: string[]) {
    this.replies = [...replies];
  }

  async readLine(): Promise<string> {
    const line = this.replies.shift();
    if (line === undefined) throw new Error("Fake SMTP server ran out of replies.");
    return line;
  }

  async writeLine(line: string): Promise<void> {
    this.written.push(line);
  }

  async writeRaw(data: string): Promise<void> {
    this.written.push(data);
  }

  async startTls(): Promise<void> {
    this.tlsUpgraded = true;
  }

  close(): void {
    this.closed = true;
  }
}

/** Replies for a full successful send on an implicit-TLS connection. */
function successReplies(): string[] {
  return [
    "220 smtp.test.invalid ESMTP ready",
    "250-smtp.test.invalid greets you",
    "250 AUTH LOGIN PLAIN",
    "334 VXNlcm5hbWU6",
    "334 UGFzc3dvcmQ6",
    "235 2.7.0 Authentication successful",
    "250 2.1.0 Sender OK",
    "250 2.1.5 Recipient OK",
    "354 End data with <CR><LF>.<CR><LF>",
    "250 2.0.0 Ok: queued as ABC123",
  ];
}

describe("SMTP client", () => {
  let savedEnv: Record<string, string | undefined> = {};

  beforeEach(() => {
    savedEnv = {};
    for (const name of SMTP_ENV) {
      savedEnv[name] = process.env[name];
      delete process.env[name];
    }
    __resetSmtpForTests();
  });

  afterEach(() => {
    for (const name of SMTP_ENV) {
      if (savedEnv[name] === undefined) delete process.env[name];
      else process.env[name] = savedEnv[name]!;
    }
    __resetSmtpForTests();
  });

  it("refuses without credentials and never opens a connection", async () => {
    let connects = 0;
    const connector: SmtpConnector = async () => {
      connects += 1;
      return new FakeConnection([]);
    };
    __setSmtpConnectorForTests(connector);
    const result = await sendEmail({ to: FAKE_TO, subject: "Hi", textBody: "Hello.", htmlBody: "<p>Hello.</p>" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("PROVIDER_NOT_CONFIGURED");
    expect(connects).toBe(0);
  });

  it("refuses a malformed recipient without opening a connection", async () => {
    setSmtpEnv();
    let connects = 0;
    __setSmtpConnectorForTests(async () => {
      connects += 1;
      return new FakeConnection([]);
    });
    const result = await sendEmail({ to: "not-an-email", subject: "Hi", textBody: "Hello.", htmlBody: "<p>Hello.</p>" });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("INVALID_RECIPIENT");
      expect(result.error.transient).toBe(false);
    }
    expect(connects).toBe(0);
  });

  it("succeeds only on SMTP 250 acceptance, over implicit TLS on 465", async () => {
    setSmtpEnv();
    const connections: FakeConnection[] = [];
    __setSmtpConnectorForTests(async (host, port, implicitTls) => {
      expect(host).toBe(FAKE_HOST);
      expect(port).toBe(465);
      expect(implicitTls).toBe(true);
      const conn = new FakeConnection(successReplies());
      connections.push(conn);
      return conn;
    });
    const result = await sendEmail({
      to: FAKE_TO,
      subject: "Your first look is ready.",
      textBody: "Your first look is ready. Open: /command-center",
      htmlBody: "<p>Your first look is ready.</p>",
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.providerResponse).toContain("250 2.0.0 Ok");
    expect(connections).toHaveLength(1);
    const written = connections[0].written.join("\n");
    expect(written).toContain("EHLO claritycreditpros.com");
    expect(written).toContain("AUTH LOGIN");
    expect(written).toContain(`MAIL FROM:<${FAKE_FROM}>`);
    expect(written).toContain(`RCPT TO:<${FAKE_TO}>`);
    expect(written).toContain("DATA");
    // Message-ID and List-Unsubscribe are in the DATA payload.
    expect(written).toMatch(/Message-ID: <[0-9a-f]+@claritycreditpros\.com>/);
    expect(written).toContain(`List-Unsubscribe: <mailto:${FAKE_FROM}?subject=Unsubscribe>`);
    // The password never appears in any returned object.
    expect(JSON.stringify(result)).not.toContain(FAKE_PASSWORD);
    // ...and never in plaintext on the wire either (AUTH LOGIN sends
    // base64). The base64 of the password is the protocol itself.
    expect(written).not.toContain(FAKE_PASSWORD);
    expect(written).toContain(Buffer.from(FAKE_USER, "utf8").toString("base64"));
  });

  it("upgrades with STARTTLS on 587 and re-issues EHLO", async () => {
    setSmtpEnv({ SMTP_PORT: "587" });
    const connections: FakeConnection[] = [];
    __setSmtpConnectorForTests(async (host, port, implicitTls) => {
      expect(port).toBe(587);
      expect(implicitTls).toBe(false);
      const conn = new FakeConnection([
        "220 smtp.test.invalid ESMTP ready",
        "250-smtp.test.invalid greets you",
        "250 STARTTLS",
        "220 2.0.0 Ready to start TLS",
        "250-smtp.test.invalid greets you",
        "250 AUTH LOGIN",
        "334 VXNlcm5hbWU6",
        "334 UGFzc3dvcmQ6",
        "235 2.7.0 Authentication successful",
        "250 2.1.0 Sender OK",
        "250 2.1.5 Recipient OK",
        "354 End data with <CR><LF>.<CR><LF>",
        "250 2.0.0 Ok",
      ]);
      connections.push(conn);
      return conn;
    });
    const result = await sendEmail({ to: FAKE_TO, subject: "Hi", textBody: "Hello.", htmlBody: "<p>Hello.</p>" });
    expect(result.ok).toBe(true);
    expect(connections[0].tlsUpgraded).toBe(true);
    const ehlos = connections[0].written.filter((l) => l.startsWith("EHLO"));
    expect(ehlos).toHaveLength(2);
    expect(connections[0].written).toContain("STARTTLS");
  });

  it("refuses plain SMTP on another port without STARTTLS, and allows it with SMTP_STARTTLS=1", async () => {
    setSmtpEnv({ SMTP_PORT: "2525" });
    let connects = 0;
    __setSmtpConnectorForTests(async () => {
      connects += 1;
      return new FakeConnection([]);
    });
    const refused = await sendEmail({ to: FAKE_TO, subject: "Hi", textBody: "Hello.", htmlBody: "<p>Hello.</p>" });
    expect(refused.ok).toBe(false);
    if (!refused.ok) {
      expect(refused.error.transient).toBe(false);
      expect(refused.error.message).toMatch(/without STARTTLS/);
    }
    expect(connects).toBe(0);

    setSmtpEnv({ SMTP_PORT: "2525", SMTP_STARTTLS: "1" });
    __setSmtpConnectorForTests(async () => {
      connects += 1;
      return new FakeConnection([
        "220 smtp.test.invalid ESMTP ready",
        "250 smtp.test.invalid",
        "220 2.0.0 Ready to start TLS",
        "250 smtp.test.invalid",
        "334 VXNlcm5hbWU6",
        "334 UGFzc3dvcmQ6",
        "235 2.7.0 Authentication successful",
        "250 2.1.0 Sender OK",
        "250 2.1.5 Recipient OK",
        "354 End data with <CR><LF>.<CR><LF>",
        "250 2.0.0 Ok",
      ]);
    });
    const allowed = await sendEmail({ to: FAKE_TO, subject: "Hi", textBody: "Hello.", htmlBody: "<p>Hello.</p>" });
    expect(allowed.ok).toBe(true);
    expect(connects).toBe(1);
  });

  it("auth failure (535) is permanent and never retried, and never leaks the password", async () => {
    setSmtpEnv();
    let connects = 0;
    __setSmtpConnectorForTests(async () => {
      connects += 1;
      return new FakeConnection([
        "220 smtp.test.invalid ESMTP ready",
        "250 smtp.test.invalid",
        "334 VXNlcm5hbWU6",
        "334 UGFzc3dvcmQ6",
        "535 5.7.8 Authentication credentials invalid",
      ]);
    });
    const result = await sendEmail({ to: FAKE_TO, subject: "Hi", textBody: "Hello.", htmlBody: "<p>Hello.</p>" });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("SMTP_AUTH_FAILED");
      expect(result.error.transient).toBe(false);
    }
    expect(connects).toBe(1);
    expect(JSON.stringify(result)).not.toContain(FAKE_PASSWORD);
  });

  it("a transient 4xx retries (max 3 attempts) and then succeeds", async () => {
    setSmtpEnv();
    let connects = 0;
    __setSmtpConnectorForTests(async () => {
      connects += 1;
      // First two attempts: the server is temporarily unavailable at
      // RCPT; the third attempt accepts.
      const replies =
        connects < 3
          ? [
              "220 smtp.test.invalid ESMTP ready",
              "250 smtp.test.invalid",
              "334 VXNlcm5hbWU6",
              "334 UGFzc3dvcmQ6",
              "235 2.7.0 Authentication successful",
              "250 2.1.0 Sender OK",
              "451 4.7.1 Try again later",
            ]
          : successReplies();
      return new FakeConnection(replies);
    });
    const result = await sendEmail({ to: FAKE_TO, subject: "Hi", textBody: "Hello.", htmlBody: "<p>Hello.</p>" });
    expect(result.ok).toBe(true);
    expect(connects).toBe(3);
  });

  it("a transient failure that never clears fails after 3 attempts", async () => {
    setSmtpEnv();
    let connects = 0;
    __setSmtpConnectorForTests(async () => {
      connects += 1;
      return new FakeConnection(["421 4.7.0 Service unavailable"]);
    });
    const result = await sendEmail({ to: FAKE_TO, subject: "Hi", textBody: "Hello.", htmlBody: "<p>Hello.</p>" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.transient).toBe(true);
    expect(connects).toBe(3);
  });

  it("a permanent 5xx fails immediately without retry", async () => {
    setSmtpEnv();
    let connects = 0;
    __setSmtpConnectorForTests(async () => {
      connects += 1;
      return new FakeConnection([
        "220 smtp.test.invalid ESMTP ready",
        "250 smtp.test.invalid",
        "334 VXNlcm5hbWU6",
        "334 UGFzc3dvcmQ6",
        "235 2.7.0 Authentication successful",
        "250 2.1.0 Sender OK",
        "550 5.1.1 Recipient rejected",
      ]);
    });
    const result = await sendEmail({ to: FAKE_TO, subject: "Hi", textBody: "Hello.", htmlBody: "<p>Hello.</p>" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.transient).toBe(false);
    expect(connects).toBe(1);
  });

  it("dot-stuffs a line starting with a dot in the DATA payload", async () => {
    setSmtpEnv();
    const connections: FakeConnection[] = [];
    __setSmtpConnectorForTests(async () => {
      const conn = new FakeConnection(successReplies());
      connections.push(conn);
      return conn;
    });
    const result = await sendEmail({
      to: FAKE_TO,
      subject: "Hi",
      textBody: "First line.\n.Second line starts with a dot.",
      htmlBody: "<p>Hi.</p>",
    });
    expect(result.ok).toBe(true);
    const data = connections[0].written.find((w) => w.includes("First line."));
    expect(data).toBeDefined();
    expect(data).toContain("\r\n..Second line starts with a dot.");
  });

  it("a non-numeric SMTP_PORT is a permanent failure", async () => {
    setSmtpEnv({ SMTP_PORT: "not-a-port" });
    let connects = 0;
    __setSmtpConnectorForTests(async () => {
      connects += 1;
      return new FakeConnection([]);
    });
    const result = await sendEmail({ to: FAKE_TO, subject: "Hi", textBody: "Hello.", htmlBody: "<p>Hello.</p>" });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.transient).toBe(false);
      expect(result.error.message).toMatch(/not a number/);
    }
    expect(connects).toBe(0);
  });

  it("FROM defaults to the login user when SMTP_FROM is unset", async () => {
    setSmtpEnv();
    delete process.env.SMTP_FROM;
    const connections: FakeConnection[] = [];
    __setSmtpConnectorForTests(async () => {
      const conn = new FakeConnection(successReplies());
      connections.push(conn);
      return conn;
    });
    const result = await sendEmail({ to: FAKE_TO, subject: "Hi", textBody: "Hello.", htmlBody: "<p>Hello.</p>" });
    expect(result.ok).toBe(true);
    expect(connections[0].written).toContain(`MAIL FROM:<${FAKE_USER}>`);
  });

  it("CAN-SPAM footer: every sent email carries the postal address in both bodies", async () => {
    setSmtpEnv();
    const connections: FakeConnection[] = [];
    __setSmtpConnectorForTests(async () => {
      const conn = new FakeConnection(successReplies());
      connections.push(conn);
      return conn;
    });
    const result = await sendEmail({ to: FAKE_TO, subject: "Hi", textBody: "Hello.", htmlBody: "<p>Hello.</p>" });
    expect(result.ok).toBe(true);
    const written = connections[0].written.join("\n");
    expect(written).toContain("Clarity Credit Pros — Score Logic Pro LLC");
    expect(written).toContain(FAKE_POSTAL_ADDRESS);
  });

  it("CAN-SPAM footer block: no postal address on file means no send, server-side", async () => {
    setSmtpEnv();
    delete process.env.COMPANY_POSTAL_ADDRESS;
    let connects = 0;
    __setSmtpConnectorForTests(async () => {
      connects += 1;
      return new FakeConnection(successReplies());
    });
    const result = await sendEmail({ to: FAKE_TO, subject: "Hi", textBody: "Hello.", htmlBody: "<p>Hello.</p>" });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("MISSING_FOOTER_ADDRESS");
      expect(result.error.transient).toBe(false);
      expect(result.error.message).toMatch(/COMPANY_POSTAL_ADDRESS/);
      expect(result.error.message).toMatch(/7704/);
    }
    expect(connects).toBe(0);
  });

  it("SMTP health check names the missing mailbox slots and never returns the password", () => {
    const empty = smtpHealthCheck();
    expect(empty.state).toBe("NOT_CONFIGURED");
    expect(empty.missing).toContain("SMTP_PASSWORD");
    expect(JSON.stringify(empty)).not.toContain(FAKE_PASSWORD);
    setSmtpEnv();
    const configured = smtpHealthCheck();
    expect(configured.state).toBe("CONFIGURED_UNVERIFIED");
    expect(configured.missing).toEqual([]);
    expect(configured.footerAddressOnFile).toBe(true);
    expect(JSON.stringify(configured)).not.toContain(FAKE_PASSWORD);
    delete process.env.COMPANY_POSTAL_ADDRESS;
    expect(smtpHealthCheck().footerAddressOnFile).toBe(false);
    expect(getEmailFooterAddress()).toBeNull();
  });
});
