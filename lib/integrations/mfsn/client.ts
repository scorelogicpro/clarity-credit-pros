/**
 * MyFreeScoreNow API client — documented endpoints only.
 *
 * - Single-flight login; one bearer token cached per process.
 * - A 401 on a data call drops the token, logs in once more and retries once.
 * - 5xx / 429 / network errors retry with exponential backoff + jitter.
 * - A circuit breaker opens after 5 consecutive provider faults and fails
 *   fast for 30 s, so a provider outage never stalls onboarding requests.
 * - Never throws for a provider or credential failure: every call returns
 *   a typed result. No password, token or client token ever appears in a
 *   message, log line or diagnostic.
 */
import { mfsnConfig, type MfsnConfig } from "./config";
import { createDemoMfsnFetch } from "./demo";

export type MfsnErrorCode =
  | "NOT_CONFIGURED"
  | "NOT_ENROLLED"
  | "AUTH_FAILED"
  | "PROVIDER_UNAVAILABLE"
  | "RATE_LIMITED"
  | "BAD_RESPONSE"
  | "CIRCUIT_OPEN";

export interface MfsnError {
  code: MfsnErrorCode;
  transient: boolean;
  /** Plain words, safe to show a consumer. */
  message: string;
}

export interface MfsnProviderView {
  provider: string;
  summary?: { id?: string; reportGenerated?: number | string; [k: string]: unknown };
  [k: string]: unknown;
}

export type Mfsn3bResult = { ok: true; views: MfsnProviderView[]; raw: unknown } | { ok: false; error: MfsnError };

export interface MfsnCallStat {
  endpoint: "login" | "logout" | "report3b";
  status: number | null;
  ok: boolean;
  latencyMs: number;
  code?: MfsnErrorCode;
  at: string;
}

const PATHS = {
  login: "/api/auth/login",
  logout: "/api/auth/logout",
  report3b: "/api/auth/fetch-3B-json",
} as const;

const MESSAGES: Record<MfsnErrorCode, string> = {
  NOT_CONFIGURED: "Report import from MyFreeScoreNow isn't connected yet.",
  NOT_ENROLLED: "We couldn't find an active MyFreeScoreNow membership for that email. Use the email on your MyFreeScoreNow account, or finish enrolling first.",
  AUTH_FAILED: "MyFreeScoreNow is temporarily unavailable. Please try again shortly.",
  PROVIDER_UNAVAILABLE: "MyFreeScoreNow isn't responding right now. Your progress is saved — try again in a few minutes.",
  RATE_LIMITED: "MyFreeScoreNow is busy right now. Please try again in a minute.",
  BAD_RESPONSE: "MyFreeScoreNow sent a report we couldn't read. Our team has been notified.",
  CIRCUIT_OPEN: "MyFreeScoreNow isn't responding right now. Your progress is saved — try again in a few minutes.",
};

const err = (code: MfsnErrorCode): MfsnError => ({
  code,
  transient: code === "PROVIDER_UNAVAILABLE" || code === "RATE_LIMITED" || code === "CIRCUIT_OPEN",
  message: MESSAGES[code],
});

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

class Breaker {
  private failures = 0;
  private openedAt: number | null = null;
  constructor(private readonly threshold = 5, private readonly cooldownMs = 30_000) {}
  get state(): "closed" | "open" | "half_open" {
    if (this.openedAt === null) return "closed";
    return Date.now() - this.openedAt >= this.cooldownMs ? "half_open" : "open";
  }
  ok() {
    this.failures = 0;
    this.openedAt = null;
  }
  fail() {
    this.failures += 1;
    if (this.state === "half_open" || this.failures >= this.threshold) this.openedAt = Date.now();
  }
}

type CallOutcome = { ok: true; body: unknown } | { ok: false; error: MfsnError; status: number | null };

export class MfsnClient {
  private token: string | null = null;
  private loginInFlight: Promise<{ ok: true } | { ok: false; error: MfsnError }> | null = null;
  readonly breaker = new Breaker();
  private readonly stats: MfsnCallStat[] = [];

  constructor(
    private readonly cfg: MfsnConfig,
    private readonly fetchImpl: typeof fetch = cfg.demo ? createDemoMfsnFetch() : fetch,
    private readonly retries = 3,
  ) {}

  /** Recent call stats for the status page (no payloads, no secrets). */
  recentCalls(): MfsnCallStat[] {
    return this.stats.slice(-200);
  }

  async login(): Promise<{ ok: true } | { ok: false; error: MfsnError }> {
    if (this.loginInFlight) return this.loginInFlight;
    this.loginInFlight = (async () => {
      const r = await this.call("login", { email: this.cfg.apiEmail, password: this.cfg.apiPassword }, null);
      if (!r.ok) return { ok: false as const, error: r.status === 401 || r.status === 404 ? err("AUTH_FAILED") : r.error };
      const token = (r.body as { token?: unknown })?.token;
      if (typeof token !== "string" || !token) return { ok: false as const, error: err("BAD_RESPONSE") };
      this.token = token;
      return { ok: true as const };
    })().finally(() => {
      this.loginInFlight = null;
    });
    return this.loginInFlight;
  }

  async logout(): Promise<void> {
    const t = this.token;
    this.token = null;
    if (t) await this.call("logout", {}, t);
  }

  /** Latest three-bureau report for an enrolled member, keyed by the member's MFSN email. */
  async fetch3B(memberEmail: string): Promise<Mfsn3bResult> {
    for (let attempt = 0; ; attempt++) {
      const r = await this.fetch3BOnce(memberEmail);
      if (r.ok || !r.error.transient || r.error.code === "CIRCUIT_OPEN" || attempt >= this.retries) return r;
      await sleep(Math.random() * Math.min(4000, 250 * 2 ** attempt));
    }
  }

  private async fetch3BOnce(memberEmail: string): Promise<Mfsn3bResult> {
    if (!this.token) {
      const l = await this.login();
      if (!l.ok) return l;
    }
    const body = { email: memberEmail, client_token: this.cfg.clientToken };
    let r = await this.call("report3b", body, this.token);
    if (!r.ok && r.status === 401) {
      // Expired or revoked token: one fresh login, one retry.
      this.token = null;
      const l = await this.login();
      if (!l.ok) return l;
      r = await this.call("report3b", body, this.token);
      if (!r.ok && r.status === 401) return { ok: false, error: err("AUTH_FAILED") };
    }
    if (!r.ok) return { ok: false, error: r.error };
    const views = (r.body as { data?: { providerViews?: unknown } })?.data?.providerViews;
    const valid =
      Array.isArray(views) &&
      views.length > 0 &&
      views.every((v) => v && typeof v === "object" && typeof (v as { provider?: unknown }).provider === "string");
    if ((r.body as { success?: unknown })?.success !== true || !valid) {
      this.breaker.fail();
      return { ok: false, error: err("BAD_RESPONSE") };
    }
    return { ok: true, views: views as MfsnProviderView[], raw: r.body };
  }

  private async call(endpoint: keyof typeof PATHS, payload: unknown, bearer: string | null): Promise<CallOutcome> {
    const started = Date.now();
    const record = (status: number | null, ok: boolean, code?: MfsnErrorCode) =>
      this.stats.push({ endpoint, status, ok, latencyMs: Date.now() - started, code, at: new Date().toISOString() });
    if (this.breaker.state === "open") {
      record(null, false, "CIRCUIT_OPEN");
      return { ok: false, error: err("CIRCUIT_OPEN"), status: null };
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.cfg.timeoutMs);
    try {
      const res = await this.fetchImpl(this.cfg.baseUrl + PATHS[endpoint], {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
          ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
        },
        body: JSON.stringify(payload),
        signal: ctrl.signal,
        cache: "no-store",
      });
      const text = await res.text();
      let json: unknown = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        json = null;
      }
      if (res.ok) {
        if (json === null) {
          this.breaker.fail();
          record(res.status, false, "BAD_RESPONSE");
          return { ok: false, error: err("BAD_RESPONSE"), status: res.status };
        }
        this.breaker.ok();
        record(res.status, true);
        return { ok: true, body: json };
      }
      let code: MfsnErrorCode;
      if (res.status === 404) code = endpoint === "login" ? "AUTH_FAILED" : "NOT_ENROLLED";
      else if (res.status === 401) code = "AUTH_FAILED";
      else if (res.status === 429) code = "RATE_LIMITED";
      else if (res.status >= 500) code = "PROVIDER_UNAVAILABLE";
      else code = "BAD_RESPONSE";
      if (code === "PROVIDER_UNAVAILABLE" || code === "RATE_LIMITED") this.breaker.fail();
      // A member who is not enrolled is a correct answer, not a failed call.
      record(res.status, code === "NOT_ENROLLED", code);
      return { ok: false, error: err(code), status: res.status };
    } catch {
      this.breaker.fail();
      record(null, false, "PROVIDER_UNAVAILABLE");
      return { ok: false, error: err("PROVIDER_UNAVAILABLE"), status: null };
    } finally {
      clearTimeout(timer);
    }
  }
}

let shared: MfsnClient | null = null;
let sharedKey = "";

/** Process-wide client (one token cache and breaker), or null when not configured. */
export function getMfsnClient(): MfsnClient | null {
  const cfg = mfsnConfig();
  if (!cfg) return null;
  const key = `${cfg.demo}|${cfg.baseUrl}|${cfg.apiEmail}`;
  if (!shared || key !== sharedKey) {
    shared = new MfsnClient(cfg);
    sharedKey = key;
  }
  return shared;
}

/** Tests only. */
export function __resetMfsnClientForTests(): void {
  shared = null;
  sharedKey = "";
}

export const MFSN_ERROR_MESSAGES = MESSAGES;
