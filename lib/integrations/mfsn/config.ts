/**
 * MyFreeScoreNow (MFSN) partner API — server-side configuration.
 *
 * Every value comes from the server environment (Render). Nothing here
 * is ever sent to the browser, logged, or echoed in an error.
 *
 * Endpoints are the ones published in the MFSN partner portal
 * (APIs-Automation, verified 2026-12-04):
 *   POST /api/auth/login          { email, password }      -> { token }
 *   POST /api/auth/logout         Bearer token
 *   POST /api/auth/fetch-3B-json  { email, client_token }  -> { data.providerViews[] }
 * Enrollment, Credit Snapshot, Funding Snapshot, Get Plan Details and the
 * Payment API are locked in the portal; nothing here calls them.
 */

export const MFSN_DEFAULT_BASE_URL = "https://api.myfreescorenow.com";
export const MFSN_DEFAULT_ENROLL_URL = "https://app.myfreescorenow.com/enroll/C02C2080";

export const MFSN_POLICIES = {
  privacy: "https://app.myfreescorenow.com/privacy-policy",
  cancellation: "https://app.myfreescorenow.com/cancel-policy",
  refund: "https://app.myfreescorenow.com/refund-policy",
} as const;

/** Affiliate plan options shown in the MFSN portal (2026-12-04). Billed by MFSN. */
export const MFSN_PLANS = [
  { id: "monthly", label: "Monthly", price: "$49.99", period: "per month", note: null },
  { id: "quarterly", label: "Quarterly", price: "$134.97", period: "every 3 months", note: "10% off" },
  { id: "half_yearly", label: "Half-yearly", price: "$254.95", period: "every 6 months", note: "15% off" },
  { id: "annual", label: "Annual", price: "$479.90", period: "per year", note: "20% off" },
] as const;

export interface MfsnConfig {
  /** In-process demo API with SYNTHETIC data (MFSN_DEMO=true). Never real data. */
  demo: boolean;
  baseUrl: string;
  apiEmail: string;
  apiPassword: string;
  clientToken: string;
  enrollUrl: string;
  /** Query parameter MFSN reads as a sub-ID; unset until MFSN confirms one. */
  subIdParam: string | null;
  timeoutMs: number;
}

const clean = (v: string | undefined) => (v ?? "").trim().replace(/^["']|["']$/g, "");

export function isMfsnDemo(): boolean {
  return clean(process.env.MFSN_DEMO) === "true";
}

/** The config, or null when the live credentials are incomplete. Demo mode needs none. */
export function mfsnConfig(): MfsnConfig | null {
  const demo = isMfsnDemo();
  const base = {
    demo,
    baseUrl: (clean(process.env.MFSN_API_BASE_URL) || MFSN_DEFAULT_BASE_URL).replace(/\/+$/, ""),
    enrollUrl: clean(process.env.MFSN_ENROLL_URL) || MFSN_DEFAULT_ENROLL_URL,
    subIdParam: clean(process.env.MFSN_SUBID_PARAM) || null,
    timeoutMs: Number(clean(process.env.MFSN_TIMEOUT_MS)) || 15_000,
  };
  if (demo) {
    return { ...base, apiEmail: "demo@claritycreditpros.com", apiPassword: "demo", clientToken: "CAPIK#demo" };
  }
  const apiEmail = clean(process.env.MFSN_API_EMAIL);
  const apiPassword = clean(process.env.MFSN_API_PASSWORD);
  const clientToken = clean(process.env.MFSN_CLIENT_TOKEN);
  if (!apiEmail || !apiPassword || !clientToken) return null;
  return { ...base, apiEmail, apiPassword, clientToken };
}

/** Which of the three live credentials are missing — names only, never values. */
export function mfsnMissingCredentials(): string[] {
  if (isMfsnDemo()) return [];
  return (["MFSN_API_EMAIL", "MFSN_API_PASSWORD", "MFSN_CLIENT_TOKEN"] as const).filter((k) => !clean(process.env[k]));
}

/** Enrollment link for one onboarding session; the click id rides as a sub-ID only once MFSN names the parameter. */
export function mfsnEnrollUrl(clickId: string): string {
  const cfg = mfsnConfig();
  const url = new URL(cfg?.enrollUrl ?? (clean(process.env.MFSN_ENROLL_URL) || MFSN_DEFAULT_ENROLL_URL));
  const param = cfg?.subIdParam ?? (clean(process.env.MFSN_SUBID_PARAM) || null);
  if (param) url.searchParams.set(param, clickId);
  return url.toString();
}
