/**
 * Ops-page audit fixes — page-by-page source assertions.
 *
 * The audit's /command-center, /tracking, /regulatory,
 * /consents-settings, /messages, and /status findings are fixed in
 * the page components (client components are asserted on source
 * here, the repo's established pattern for page copy/behaviour —
 * see tests/ui-buttons.test.ts and tests/tier6.test.ts); the
 * behaviour behind them is unit-tested in
 * tests/ops-pages-session.test.ts.
 */
import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";

function src(rel: string): string {
  return fs.readFileSync(path.join(process.cwd(), rel), "utf-8");
}

describe("blocker — no ops page hardcodes the synthetic consumer as 'yours'", () => {
  // G-M2, P1-7 / P1 Wave 2a: /command-center, /tracking,
  // /regulatory, /messages, and /consents-settings show a
  // signed-out empty state — no synthetic-consumer default, no
  // demo banner. /consents-settings joined them in Wave 2a (it
  // kept the demo default through P1-7).
  const SIGNED_OUT_PAGES = [
    "app/command-center/page.tsx",
    "app/tracking/page.tsx",
    "app/regulatory/page.tsx",
    "app/messages/page.tsx",
    "app/consents-settings/page.tsx",
  ];
  for (const page of SIGNED_OUT_PAGES) {
    it(`${page}: resolves the consumer from ?session= and shows the signed-out empty state when there is none`, () => {
      const s = src(page);
      expect(s).not.toContain('const CONSUMER_ID = "synthetic-consumer-1"');
      expect(s).not.toContain("synthetic-consumer-1");
      expect(s).not.toContain("DEMO_CONSUMER_ID");
      expect(s).not.toContain("DEMO_CONSUMER_NOTICE");
      expect(s).toContain("resolveSessionConsumer");
      expect(s).toContain("window.location.search");
      expect(s).toContain("CONSUMER_SESSION_REQUIRED_MESSAGE");
      expect(s).toContain('useState("")');
    });
  }
});

describe("command-center fixes", () => {
  const s = () => src("app/command-center/page.tsx");

  it("auto-loads on mount with distinct loading / error / empty states", () => {
    expect(s()).toMatch(/useEffect\(\(\) => \{\s*let cancelled/);
    expect(s()).toContain("Loading your records…");
    expect(s()).toContain("LOAD_ERROR_MESSAGE");
    expect(s()).toContain("No Command Center state loaded yet.");
  });

  it("digest toggle no longer promises a daily digest nothing sends", () => {
    expect(s()).toContain("DIGEST_ON_MESSAGE");
    expect(s()).not.toContain("held for the daily digest");
  });

  it("notification controls live once, on Consents & Settings — Command Center links there", () => {
    expect(s()).toContain("Change notification settings");
    expect(s()).toContain("/consents-settings");
    expect(s()).not.toContain('type="time"');
    expect(s()).not.toMatch(/Quiet hours: \{prefs\.quietHoursStart\}/);
  });

  it("channel 'unknown' renders as 'not set yet' and text without a phone warns", () => {
    expect(s()).toContain("channelLabel(prefs.channel)");
    expect(s()).toContain("NO_PHONE_MESSAGE");
    expect(s()).not.toContain("Channel: {prefs.channel}");
  });

  it("unsubscribe uses the accurate consents-settings wording on both pages", () => {
    expect(s()).toContain("UNSUBSCRIBE_MESSAGE");
    expect(s()).toContain("UNSUBSCRIBE_FOOTNOTE");
    expect(s()).not.toContain("Email unsubscribed for non-essential messages.");
  });

  it("'I got mail' success links to /documents", () => {
    expect(s()).toContain("mailRecorded");
    expect(s()).toContain('href="/documents"');
    expect(s()).toContain("Open your documents to upload it");
  });
});

describe("tracking fixes", () => {
  const s = () => src("app/tracking/page.tsx");

  it("auto-loads on mount with distinct loading / error / empty states", () => {
    expect(s()).toMatch(/useEffect\(\(\) => \{\s*let cancelled/);
    expect(s()).toContain("Loading your tracking log…");
    expect(s()).toContain("LOAD_ERROR_MESSAGE");
    expect(s()).toContain("No tracking log yet — tracking opens when the first document is drafted.");
  });

  it("each row renders sent date, delivery method, and dispute round", () => {
    expect(s()).toContain("Sent: {row.dateSent");
    expect(s()).toContain("{row.deliveryMethod");
    expect(s()).toContain("Dispute round: {row.disputeRound}");
  });

  it("tracking numbers link to USPS tracking", () => {
    expect(s()).toContain("https://tools.usps.com/go/TrackConfirmAction_input?qtc_tLabels1=");
    expect(s()).toContain("encodeURIComponent(row.trackingNumber)");
  });
});

describe("regulatory fixes", () => {
  const s = () => src("app/regulatory/page.tsx");

  it("auto-loads on mount with distinct loading / error / empty states", () => {
    expect(s()).toMatch(/useEffect\(\(\) => \{\s*let cancelled/);
    expect(s()).toContain("Loading your freeze complaints…");
    expect(s()).toContain("Loading your dispute complaints…");
    expect(s()).toContain("LOAD_ERROR_MESSAGE");
  });

  it("dispute complaints show status + approval like freeze complaints", () => {
    expect(s()).toContain("disputeComplaintDisplay(d.readiness)");
    expect(s()).toContain("Status: {display.status} ({display.approval})");
    expect(s()).toContain("(approved by you)");
    expect(s()).toContain("(awaiting your approval)");
  });

  it("freeze rows show the human agency name, not the raw agencyId", () => {
    expect(s()).toContain("findAgency(c.agencyId)?.legalName");
    expect(s()).not.toContain("{c.agencyId} →");
  });
});

describe("consents-settings fixes", () => {
  const s = () => src("app/consents-settings/page.tsx");

  it("auto-loads on mount with distinct loading / error / empty states", () => {
    expect(s()).toMatch(/useEffect\(\(\) => \{\s*let cancelled/);
    expect(s()).toContain("Loading your consents…");
    expect(s()).toContain("Loading your notification settings…");
    expect(s()).toContain("LOAD_ERROR_MESSAGE");
  });

  it("digest toggle uses the no-schedule copy", () => {
    expect(s()).toContain("DIGEST_ON_MESSAGE");
    expect(s()).not.toContain("held for the daily digest");
  });

  it("quiet hours + timezone are real inputs wired to the PATCH fields", () => {
    expect(s()).toContain('type="time"');
    expect(s()).toContain("Save quiet hours");
    expect(s()).toContain("quietHoursStart: qhStart");
    expect(s()).toContain("quietHoursEnd: qhEnd");
    expect(s()).toContain("timezone: qhTimezone");
  });

  it("channel renders 'not set yet', text without a phone warns, unsubscribe wording is accurate", () => {
    expect(s()).toContain("channelLabel(prefs.channel)");
    expect(s()).toContain("NO_PHONE_MESSAGE");
    expect(s()).toContain("UNSUBSCRIBE_MESSAGE");
    expect(s()).toContain("UNSUBSCRIBE_FOOTNOTE");
    expect(s()).not.toContain("Channel: {prefs.channel}");
  });
});

describe("messages fixes", () => {
  const s = () => src("app/messages/page.tsx");

  it("auto-loads the thread on mount with a loading state", () => {
    expect(s()).toMatch(/useEffect\(\(\) => \{\s*let cancelled/);
    expect(s()).toContain("Loading messages…");
  });

  it("confirms a successful send with 'Message sent.'", () => {
    expect(s()).toContain('setMessage("Message sent.")');
  });

  it("Send is disabled while the body is empty/whitespace and the body is trimmed before posting", () => {
    expect(s()).toContain("disabled={body.trim().length === 0}");
    expect(s()).toContain("const trimmed = body.trim()");
    expect(s()).toContain("body: trimmed");
  });
});

describe("status page fix", () => {
  const s = () => src("app/status/page.tsx");

  it("heading is 'System status', not the internal 'Foundation status — Session 0'", () => {
    expect(s()).toContain("System status");
    expect(s()).not.toContain("Foundation status — Session 0");
  });

  it("renders live persistence mode + mirror-error count / last error from /api/status data", () => {
    expect(s()).toContain("getPersistenceStatus");
    expect(s()).toContain("Persistence health");
    expect(s()).toContain("Mode: {persistence.mode}");
    expect(s()).toContain("Mirror errors: {persistence.mirrorErrors}");
    expect(s()).toContain("Last error:");
    expect(s()).toContain("persistence.lastError");
  });
});

describe("digest scheduler — the Render cron calls the flush endpoint (D-C2, P1-3)", () => {
  it("the flush route names the Render cron schedule that calls it", () => {
    expect(src("app/api/command-center/notifications/flush/route.ts")).toContain("Render cron");
    expect(src("app/api/command-center/notifications/flush/route.ts")).toContain("clarity-credit-pros-notification-flush");
    expect(src("app/api/command-center/notifications/flush/route.ts")).not.toContain(
      "no automatic schedule exists in this repo",
    );
  });

  it("render.yaml declares a cron job that POSTs to the flush endpoint once a day (08:00 America/Chicago), with the cron secret and no caller-supplied now", () => {
    const yaml = src("render.yaml");
    expect(yaml).toContain("type: cron");
    expect(yaml).toContain("clarity-credit-pros-notification-flush");
    // Strictly daily, fixed America/Chicago hour (Forced Phase 1
    // (c)): 08:00 CST / 09:00 CDT — Render cron is UTC, so the
    // schedule is 14:00 UTC. The old rolling 15-minute batch is
    // gone; the digest is keyed on the sent_on Chicago date.
    expect(yaml).toContain('schedule: "0 14 * * *"');
    expect(yaml).not.toContain('schedule: "*/15 * * * *"');
    expect(yaml).toContain("/api/command-center/notifications/flush");
    // Auth (FA-004, auth-repair wave): the cron presents the
    // CRON_SECRET shared secret as the X-Cron-Secret header.
    expect(yaml).toContain('-H "X-Cron-Secret: $CRON_SECRET"');
    // Server time only: the call sends an empty body — no
    // caller-supplied `now` (FA-005). The cron's startCommand is
    // the last one in the file (the web service has its own).
    expect(yaml).toContain("-d '{}'");
    const command = yaml.slice(yaml.lastIndexOf("startCommand:"));
    expect(command).not.toContain("now");
  });
});
