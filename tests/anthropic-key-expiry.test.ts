/**
 * Anthropic key expiry tests (Phase 3, forced completion,
 * 2026-11-21).
 *
 * The live key ('michael-api-key') expires 2026-11-29. The check
 * reads ANTHROPIC_API_KEY_EXPIRES_AT (YYYY-MM-DD) and reports
 * T-7 ("expiring-soon") and T-1 ("expiring-tomorrow") alerts in
 * /api/status, plus one console.warn per process. The expiry date
 * is a date, not a secret — no key material appears anywhere here.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  ANTHROPIC_KEY_EXPIRY_CRITICAL_DAYS,
  ANTHROPIC_KEY_EXPIRY_WARN_DAYS,
  __resetAnthropicKeyExpiryAlertForTests,
  getAnthropicKeyExpiry,
  maybeLogAnthropicKeyExpiryAlert,
} from "@/lib/integrations/anthropic-key-expiry";
import { getAnthropicStatus } from "@/lib/integrations/status";

const EXPIRY = "2026-11-29";

let savedExpiry: string | undefined;
beforeEach(() => {
  savedExpiry = process.env.ANTHROPIC_API_KEY_EXPIRES_AT;
  __resetAnthropicKeyExpiryAlertForTests();
});

afterEach(() => {
  __resetAnthropicKeyExpiryAlertForTests();
  if (savedExpiry === undefined) delete process.env.ANTHROPIC_API_KEY_EXPIRES_AT;
  else process.env.ANTHROPIC_API_KEY_EXPIRES_AT = savedExpiry;
  vi.restoreAllMocks();
});

describe("getAnthropicKeyExpiry — expiry math", () => {
  it("T-7 is expiring-soon (7 days left) and T-8 is ok", () => {
    process.env.ANTHROPIC_API_KEY_EXPIRES_AT = EXPIRY;
    expect(ANTHROPIC_KEY_EXPIRY_WARN_DAYS).toBe(7);
    const tMinus7 = getAnthropicKeyExpiry(new Date("2026-11-22T12:00:00Z"));
    expect(tMinus7.status).toBe("expiring-soon");
    expect(tMinus7.daysRemaining).toBe(7);
    expect(tMinus7.expiresAt).toBe(EXPIRY);
    expect(tMinus7.message).toContain("7 days");

    const tMinus8 = getAnthropicKeyExpiry(new Date("2026-11-21T12:00:00Z"));
    expect(tMinus8.status).toBe("ok");
    expect(tMinus8.daysRemaining).toBe(8);
    expect(tMinus8.message).toBeNull();
  });

  it("T-1 is expiring-tomorrow (1 day left)", () => {
    process.env.ANTHROPIC_API_KEY_EXPIRES_AT = EXPIRY;
    expect(ANTHROPIC_KEY_EXPIRY_CRITICAL_DAYS).toBe(1);
    const tMinus1 = getAnthropicKeyExpiry(new Date("2026-11-28T09:30:00Z"));
    expect(tMinus1.status).toBe("expiring-tomorrow");
    expect(tMinus1.daysRemaining).toBe(1);
    expect(tMinus1.message).toContain("TOMORROW");
  });

  it("a late-evening check the day before expiry still reads 1 day, not 0", () => {
    process.env.ANTHROPIC_API_KEY_EXPIRES_AT = EXPIRY;
    const late = getAnthropicKeyExpiry(new Date("2026-11-28T23:59:00Z"));
    expect(late.status).toBe("expiring-tomorrow");
    expect(late.daysRemaining).toBe(1);
  });

  it("the expiry day itself is expired (0 days left) and later days stay expired", () => {
    process.env.ANTHROPIC_API_KEY_EXPIRES_AT = EXPIRY;
    const dayOf = getAnthropicKeyExpiry(new Date("2026-11-29T08:00:00Z"));
    expect(dayOf.status).toBe("expired");
    expect(dayOf.daysRemaining).toBe(0);
    expect(dayOf.message).toContain("TODAY");
    const after = getAnthropicKeyExpiry(new Date("2026-11-30T08:00:00Z"));
    expect(after.status).toBe("expired");
    expect(after.daysRemaining).toBe(-1);
  });

  it("mid-window days are expiring-soon", () => {
    process.env.ANTHROPIC_API_KEY_EXPIRES_AT = EXPIRY;
    const mid = getAnthropicKeyExpiry(new Date("2026-11-25T00:00:00Z"));
    expect(mid.status).toBe("expiring-soon");
    expect(mid.daysRemaining).toBe(4);
  });

  it("a full ISO timestamp is accepted and normalized to its date", () => {
    process.env.ANTHROPIC_API_KEY_EXPIRES_AT = "2026-11-29T00:00:00Z";
    const result = getAnthropicKeyExpiry(new Date("2026-11-22T12:00:00Z"));
    expect(result.status).toBe("expiring-soon");
    expect(result.expiresAt).toBe(EXPIRY);
  });

  it("unset is unknown and says to set the variable", () => {
    delete process.env.ANTHROPIC_API_KEY_EXPIRES_AT;
    const result = getAnthropicKeyExpiry(new Date("2026-11-22T12:00:00Z"));
    expect(result.status).toBe("unknown");
    expect(result.expiresAt).toBeNull();
    expect(result.daysRemaining).toBeNull();
    expect(result.message).toContain("ANTHROPIC_API_KEY_EXPIRES_AT is not set");
  });

  it("a malformed value is unknown and says to fix it", () => {
    process.env.ANTHROPIC_API_KEY_EXPIRES_AT = "soon";
    const result = getAnthropicKeyExpiry(new Date("2026-11-22T12:00:00Z"));
    expect(result.status).toBe("unknown");
    expect(result.message).toContain("not a valid date");
    process.env.ANTHROPIC_API_KEY_EXPIRES_AT = "2026-13-40";
    expect(getAnthropicKeyExpiry(new Date("2026-11-22T12:00:00Z")).status).toBe("unknown");
  });
});

describe("key expiry surfaces in /api/status and logs once", () => {
  it("getAnthropicStatus carries the keyExpiry field", () => {
    process.env.ANTHROPIC_API_KEY_EXPIRES_AT = EXPIRY;
    const status = getAnthropicStatus();
    // The status itself depends on the real clock (8 days out on
    // 2026-11-21, 7 on 2026-11-22), so assert the wiring, not the
    // day count — the day-count boundaries are covered above.
    expect(status.keyExpiry.expiresAt).toBe(EXPIRY);
    expect(typeof status.keyExpiry.daysRemaining).toBe("number");
    expect(["ok", "expiring-soon", "expiring-tomorrow", "expired"]).toContain(status.keyExpiry.status);
  });

  it("the alert logs one warning per process while expiring, and none while ok", () => {
    process.env.ANTHROPIC_API_KEY_EXPIRES_AT = EXPIRY;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    maybeLogAnthropicKeyExpiryAlert(new Date("2026-11-22T12:00:00Z"));
    maybeLogAnthropicKeyExpiryAlert(new Date("2026-11-22T12:00:00Z"));
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain("expires in 7 days");

    __resetAnthropicKeyExpiryAlertForTests();
    warn.mockClear();
    maybeLogAnthropicKeyExpiryAlert(new Date("2026-11-21T12:00:00Z"));
    expect(warn).not.toHaveBeenCalled();
  });

  it("the alert also fires once when expired", () => {
    process.env.ANTHROPIC_API_KEY_EXPIRES_AT = EXPIRY;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    maybeLogAnthropicKeyExpiryAlert(new Date("2026-11-30T12:00:00Z"));
    maybeLogAnthropicKeyExpiryAlert(new Date("2026-11-30T12:00:00Z"));
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain("expired");
  });
});
