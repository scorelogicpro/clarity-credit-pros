/**
 * MyFreeScoreNow membership = the Clarity Credit Pros plan.
 *
 * link():    the consumer enrolled (and paid) on MFSN, then links the
 *            membership here with both MFSN consents. One 3B pull proves
 *            the membership is active, activates the plan on the session,
 *            and imports all three bureau reports into the audit engine.
 * refresh(): re-pull for the next dispute round (unchanged reports are
 *            skipped by provider report id).
 * sync():    cron. Re-checks each linked membership at most once per
 *            STATUS_CHECK_INTERVAL; an MFSN 404 (not enrolled) ends the
 *            plan, an active membership imports any new report. MFSN
 *            exposes no member-status endpoint or webhook yet, so the
 *            3B pull is the status signal.
 * disconnect(): revokes Clarity's access and ends the plan here. It does
 *            not cancel the MFSN membership — that is done with MFSN.
 *
 * Every step writes an activity-log entry; the FCRA authorization is
 * mirrored to report_pull_authorizations and each pull to
 * report_pull_jobs (migration 0019). No member email is logged — only a
 * salted hash reference.
 */
import { createHash, randomUUID } from "crypto";
import { saveSession, type OnboardingSession, type ReportPullLink } from "@/lib/onboarding/store";
import { createMfsnReportPullProvider } from "@/lib/integrations/mfsn/provider";
import { ingestPulledReports, type IngestOutcome } from "@/lib/integrations/mfsn/ingest";
import { MFSN_CONSENT_KEYS, MFSN_CONSENT_TEXT, type MfsnConsentKey } from "@/lib/integrations/mfsn/consent-texts";
import { mirrorUpsert } from "@/lib/integrations/supabase-client";
import { logOnboardingActivity } from "@/lib/onboarding/activity-log";

export const STATUS_CHECK_INTERVAL_MS = 7 * 86_400_000;

export const consentVersion = (k: MfsnConsentKey) =>
  createHash("sha256").update(MFSN_CONSENT_TEXT[k]).digest("hex").slice(0, 16);

export const currentConsentVersions = (): Record<MfsnConsentKey, string> =>
  Object.fromEntries(MFSN_CONSENT_KEYS.map((k) => [k, consentVersion(k)])) as Record<MfsnConsentKey, string>;

/** Salted, non-reversible reference to the member email (logs and mirrors carry this, never the email). */
export function memberRef(email: string): string {
  return createHash("sha256").update(`clarity-mfsn:${email.trim().toLowerCase()}`).digest("hex").slice(0, 24);
}

export type MembershipResult =
  | { ok: true; ingest: IngestOutcome; session: OnboardingSession }
  | { ok: false; code: string; message: string; status: number };

function activity(session: OnboardingSession, action: string, detail: Record<string, unknown>): void {
  logOnboardingActivity({
    consumerId: session.consumerId,
    actor: "system:mfsn",
    action,
    sourceRecord: `session:${session.id}`,
    targetRecord: session.reportPull ? `mfsn-member:${memberRef(session.reportPull.memberEmail)}` : null,
    detail: JSON.stringify(detail),
  });
}

/** Queued, timed, best-effort mirror (lib/integrations/supabase-client). */
function mirror(table: string, row: Record<string, unknown>): void {
  mirrorUpsert(table, row, "app_id");
}

function activatePlan(session: OnboardingSession, link: ReportPullLink): void {
  const c = session.contact;
  if (!c.trial.startedAt) {
    // trial.startedAt marks "plan started" for the rest of the app (drip
    // day count, onboarding phase). An MFSN membership has no Clarity-side
    // trial clock, so endsAt stays empty.
    c.trial.startedAt = new Date().toISOString();
    c.trial.endsAt = null;
  }
  c.trial.cancelled = false;
  c.billing = {
    provider: "mfsn",
    customerId: `mfsn:${memberRef(link.memberEmail)}`,
    subscriptionId: "mfsn-membership",
    status: "active",
    updatedAt: new Date().toISOString(),
  };
}

function endPlan(session: OnboardingSession, status: "canceled" | "not_found"): void {
  const c = session.contact;
  c.trial.cancelled = true;
  c.billing = {
    provider: "mfsn",
    customerId: c.billing?.customerId ?? null,
    subscriptionId: c.billing?.subscriptionId ?? "mfsn-membership",
    status,
    updatedAt: new Date().toISOString(),
  };
}

async function pullAndIngest(session: OnboardingSession, reason: "link" | "refresh" | "sync"): Promise<MembershipResult> {
  const link = session.reportPull!;
  const jobId = randomUUID();
  // A linked MyFreeScoreNow membership always pulls from MFSN, whatever REPORT_PULL_PROVIDER says.
  const r = await createMfsnReportPullProvider().pullReports({ name: "member", memberEmail: link.memberEmail });
  const now = new Date().toISOString();
  link.lastPullAt = now;
  link.lastPullOk = r.ok;
  link.lastErrorCode = r.ok ? null : r.error.code;
  mirror("report_pull_jobs", {
    app_id: jobId,
    consumer_id: session.consumerId,
    status: r.ok ? "succeeded" : "failed",
    provider: "mfsn",
    reason,
    error_code: r.ok ? null : r.error.code,
    bureaus: r.ok ? r.reports.map((x) => x.bureau) : null,
    provider_report_ids: r.ok ? r.reports.map((x) => x.providerReportId ?? null) : null,
    finished_at: now,
  });
  if (!r.ok) {
    if (r.error.code === "MFSN_NOT_ENROLLED") endPlan(session, reason === "link" ? "not_found" : "canceled");
    activity(session, `mfsn_pull_failed`, { reason, code: r.error.code });
    saveSession(session);
    const status = r.error.code === "MFSN_NOT_ENROLLED" ? 404 : r.error.code === "REPORT_PULL_NOT_CONFIGURED" ? 503 : r.error.transient ? 503 : 502;
    return { ok: false, code: r.error.code, message: r.error.message, status };
  }
  activatePlan(session, link);
  const ingest = await ingestPulledReports(session, r.reports);
  activity(session, `mfsn_pull_succeeded`, { reason, imported: ingest.imported, unchanged: ingest.skippedUnchanged });
  saveSession(session);
  return { ok: true, ingest, session };
}

export async function linkMembership(
  session: OnboardingSession,
  input: { memberEmail: string; accepted: Partial<Record<MfsnConsentKey, boolean>> },
): Promise<MembershipResult> {
  const missing = MFSN_CONSENT_KEYS.filter((k) => input.accepted[k] !== true);
  if (missing.length) {
    return { ok: false, code: "CONSENT_REQUIRED", message: "Please read and accept both authorizations to import your reports.", status: 400 };
  }
  const email = input.memberEmail.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return { ok: false, code: "INVALID_EMAIL", message: "Enter the email address on your MyFreeScoreNow account.", status: 400 };
  }
  const now = new Date().toISOString();
  const versions = currentConsentVersions();
  session.reportPull = {
    provider: "mfsn",
    memberEmail: email,
    linkedAt: now,
    consentVersions: versions,
    lastPullAt: null,
    lastPullOk: null,
    lastErrorCode: null,
    lastReportIds: session.reportPull?.memberEmail === email ? session.reportPull.lastReportIds : {},
    lastStatusCheckAt: now,
    disconnectedAt: null,
  };
  // FCRA § 1681b(a)(2) written instruction, recorded before any pull.
  mirror("report_pull_authorizations", {
    app_id: `${session.consumerId}:mfsn:${now}`,
    consumer_id: session.consumerId,
    provider: "mfsn",
    granted_at: now,
    member_ref: memberRef(email),
    consent_text_versions: versions,
  });
  activity(session, "mfsn_membership_linked", { consentVersions: versions });
  saveSession(session);
  return pullAndIngest(session, "link");
}

function consentsCurrent(link: ReportPullLink): boolean {
  const v = currentConsentVersions();
  return MFSN_CONSENT_KEYS.every((k) => link.consentVersions[k] === v[k]);
}

export async function refreshReports(session: OnboardingSession): Promise<MembershipResult> {
  const link = session.reportPull;
  if (!link || link.disconnectedAt) {
    return { ok: false, code: "NOT_LINKED", message: "Link your MyFreeScoreNow membership first.", status: 409 };
  }
  if (!consentsCurrent(link)) {
    return { ok: false, code: "CONSENT_REQUIRED", message: "The authorization wording changed. Please review and accept it again.", status: 409 };
  }
  return pullAndIngest(session, "refresh");
}

export async function syncMembership(session: OnboardingSession, now = Date.now()): Promise<"skipped" | "active" | "ended" | "error"> {
  const link = session.reportPull;
  if (!link || link.disconnectedAt || !consentsCurrent(link)) return "skipped";
  if (link.lastStatusCheckAt && now - Date.parse(link.lastStatusCheckAt) < STATUS_CHECK_INTERVAL_MS) return "skipped";
  link.lastStatusCheckAt = new Date(now).toISOString();
  const r = await pullAndIngest(session, "sync");
  if (r.ok) return "active";
  return r.code === "MFSN_NOT_ENROLLED" ? "ended" : "error";
}

export function disconnectMembership(session: OnboardingSession): void {
  if (!session.reportPull || session.reportPull.disconnectedAt) return;
  session.reportPull.disconnectedAt = new Date().toISOString();
  endPlan(session, "canceled");
  activity(session, "mfsn_membership_disconnected", {});
  saveSession(session);
}

/** Consumer-safe status (no email in full, no report data). */
export function membershipStatus(session: OnboardingSession) {
  const link = session.reportPull;
  if (!link || link.disconnectedAt) return { linked: false as const, planStatus: session.contact.billing?.status ?? null };
  const [name = "", domain = ""] = link.memberEmail.split("@");
  return {
    linked: true as const,
    memberEmailMasked: `${name.slice(0, 2)}${"•".repeat(Math.max(1, name.length - 2))}@${domain}`,
    planStatus: session.contact.billing?.status ?? null,
    lastPullAt: link.lastPullAt,
    lastPullOk: link.lastPullOk,
    lastErrorCode: link.lastErrorCode,
    bureausImported: Object.keys(link.lastReportIds),
    consentCurrent: consentsCurrent(link),
  };
}
