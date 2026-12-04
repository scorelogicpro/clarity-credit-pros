/**
 * Paid-enrollment gate — Forced Phase 1 (f), CR-01 counsel gate.
 *
 * Paid enrollment stays OFF until counsel approves the exact
 * arrangement (3-day free trial + $49/month, no setup fee) and
 * the approval is recorded. The gate is enforced SERVER-SIDE in
 * two parts, never UI-only:
 *
 * 1. A feature flag: PAID_ENROLLMENT_ENABLED must be "true" in
 *    the server environment (declared in render.yaml, unset by
 *    default). Flipping it on is a deliberate deploy-time act.
 * 2. A DB check: a legal_approvals row (migration 0016) for scope
 *    "billing:dispute-plan:monthly" with counsel_approval.{name,
 *    firm, date} ALL populated. An empty table, a missing table
 *    (migration not applied yet), or a row with any field blank
 *    means NOT approved — fail-closed.
 *
 * Both must hold. The enrollment entry point is the trial start
 * (POST /api/onboarding/contact { trial: "start" }); the gate
 * refuses it with 403 while either part is missing. There is no
 * Stripe checkout route in the app (audit Z-8), so the trial
 * start IS the checkout surface to guard.
 *
 * CROA, 15 U.S.C. § 1679b(b): no fee is charged before the
 * services are fully performed. The trial itself collects no
 * payment; the gate keeps even the trial from starting until
 * counsel has approved the arrangement it converts into.
 *
 * The approval values come only from the owner, from counsel's
 * actual approval — nothing here invents or seeds them.
 */

import { getRepositoryAdapter } from "@/lib/integrations/supabase-client";
import { billingProvider, ENROLLMENT_SCOPES } from "./provider";

/** The Stripe plan's scope (kept as the historical constant). */
export const ENROLLMENT_SCOPE = "billing:dispute-plan:monthly";

/** The scope the active billing provider's arrangement is approved under. */
export function activeEnrollmentScope(): string {
  return ENROLLMENT_SCOPES[billingProvider()];
}

/** Counsel's approval, as recorded in legal_approvals. */
export interface CounselApproval {
  name: string;
  firm: string;
  /** Approval date, YYYY-MM-DD. */
  date: string;
}

export interface EnrollmentGateResult {
  allowed: boolean;
  /** Plain-words reason, for the 403 body. */
  reason: string;
  approval: CounselApproval | null;
}

/** The feature-flag half: PAID_ENROLLMENT_ENABLED === "true". */
export function isEnrollmentFlagEnabled(): boolean {
  return process.env.PAID_ENROLLMENT_ENABLED === "true";
}

/** True when all three approval fields are populated. */
export function isApprovalComplete(approval: CounselApproval | null | undefined): approval is CounselApproval {
  if (!approval) return false;
  return (
    typeof approval.name === "string" &&
    approval.name.trim().length > 0 &&
    typeof approval.firm === "string" &&
    approval.firm.trim().length > 0 &&
    typeof approval.date === "string" &&
    approval.date.trim().length > 0
  );
}

/** Pure gate check, over the two inputs. */
export function checkPaidEnrollmentGate(input: {
  flagEnabled: boolean;
  approval: CounselApproval | null;
}): EnrollmentGateResult {
  if (!input.flagEnabled) {
    return {
      allowed: false,
      reason:
        "Paid enrollment is off. The PAID_ENROLLMENT_ENABLED flag is not set — enrollment stays off until it is deliberately enabled.",
      approval: input.approval,
    };
  }
  if (!isApprovalComplete(input.approval)) {
    return {
      allowed: false,
      reason:
        "Paid enrollment is off. No complete counsel approval is on file — a legal_approvals record with the approver name, firm, and date is required before enrollment can start (CR-01).",
      approval: input.approval,
    };
  }
  return { allowed: true, reason: "Paid enrollment is enabled: flag on and complete counsel approval on file.", approval: input.approval };
}

// Test seam: the DB read below is replaced in tests (there is no
// live Supabase in the suite). Production never sets this.
let testApprovalOverride: CounselApproval | null | undefined;

export function __setCounselApprovalForTests(approval: CounselApproval | null): void {
  testApprovalOverride = approval;
}

export function __clearCounselApprovalForTests(): void {
  testApprovalOverride = undefined;
}

/**
 * The DB half: the latest legal_approvals row for the enrollment
 * scope, mapped to { name, firm, date }. Fail-closed: no adapter
 * (Supabase not configured), a missing table (migration 0016 not
 * applied yet), or any read error all return null — never an
 * approval. Rows with a blank field are skipped, not repaired.
 */
export async function loadCounselApproval(scope: string = activeEnrollmentScope()): Promise<CounselApproval | null> {
  if (testApprovalOverride !== undefined) return testApprovalOverride;
  const adapter = getRepositoryAdapter();
  if (!adapter) return null;
  let rows: Record<string, unknown>[];
  try {
    rows = await adapter.selectAll("legal_approvals", "created_at");
  } catch {
    return null;
  }
  const scoped = rows.filter((r) => (r.scope as string | undefined) === scope);
  // Latest first. Only rows for this scope count — an approval
  // for another scope never unlocks this one.
  for (const row of scoped.slice().reverse()) {
    const approval: CounselApproval = {
      name: typeof row.name === "string" ? row.name : "",
      firm: typeof row.firm === "string" ? row.firm : "",
      date: typeof row.approved_date === "string" ? row.approved_date : "",
    };
    if (isApprovalComplete(approval)) return approval;
  }
  return null;
}

/** Full server-side gate: flag AND DB check. */
export async function isPaidEnrollmentEnabled(): Promise<EnrollmentGateResult> {
  const flagEnabled = isEnrollmentFlagEnabled();
  const approval = flagEnabled ? await loadCounselApproval() : null;
  return checkPaidEnrollmentGate({ flagEnabled, approval });
}
