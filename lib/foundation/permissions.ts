/**
 * Roles, permissions, privacy — Master Prompt I.7.
 *
 * Roles: Consumer · Case manager · Administrator · Compliance reviewer ·
 * AI agent. Enforced with Row Level Security in Supabase; the AI agent
 * role holds the minimum scope each task needs and never holds vault
 * decrypt rights outside a document-render or submission job.
 *
 * Status isolation (I.6): dispute statuses and freeze statuses live in
 * separate columns on separate tables. Updating one never modifies the
 * other — enforced in the migration and in `assertStatusIsolation`.
 *
 * HOW ENFORCEMENT WORKS (Tier 1) — two layers, because the server
 * deliberately uses the Supabase service role (see below):
 *
 * 1. Postgres RLS (migration 0009): every table carries policies for
 *    the `anon` / `authenticated` roles. A consumer reads/writes only
 *    their own rows (`auth.uid() = consumer_id`); staff roles
 *    (case_manager, administrator, compliance_reviewer) may read;
 *    `freeze_credentials_vault` and `test_fixtures` / `test_runs`
 *    carry NO policies at all, so no direct database role can read
 *    them. No policy names the `ai_agent` role: the AI agent has no
 *    direct database access, by design — it acts only through the
 *    server, under layer 2.
 * 2. Server layer (this module): the server is the trust boundary.
 *    Every server code path that acts for the AI agent declares the
 *    minimum scope it needs (`AI_AGENT_TASK_SCOPES`) and must pass
 *    `assertAiAgentScope` before touching data; vault plaintext is
 *    gated separately in `lib/foundation/vault.ts` (`decryptForJob`
 *    allows only `document_render` / `submission` jobs).
 *
 * WHY THE SERVICE-ROLE BYPASS IS ACCEPTABLE: the service role is
 * held only by the server process (never the browser, never a model
 * prompt, never logged); all server data access goes through the
 * single repository adapter (`lib/integrations/supabase-client.ts`)
 * and the typed stores, so there is no ad-hoc query path that can
 * escape the per-task scope checks; RLS still binds every non-server
 * path (a leaked anon key, a future client-side query, a direct
 * Supabase call) to the consumer/staff policies above; and every
 * read, write, generation, approval, transmission, and status change
 * writes an append-only audit-log entry (I.9). The bypass is therefore
 * a server-trust-boundary decision, not an absence of enforcement —
 * and the day Supabase Auth is provisioned for real staff sign-in,
 * the server must be re-checked to act with the caller's JWT rather
 * than the service role wherever a direct user action is involved.
 */

export const ROLES = [
  "consumer",
  "case_manager",
  "administrator",
  "compliance_reviewer",
  "ai_agent",
] as const;

export type Role = (typeof ROLES)[number];

export const DISPUTE_STATUSES = [
  "Not Started",
  "Dispute Sent",
  "Response Received",
  "Corrected-Deleted",
  "Still Pending",
] as const;

export type DisputeStatus = (typeof DISPUTE_STATUSES)[number];

/** Module 9 freeze statuses — twenty values, separate from dispute statuses. */
export const FREEZE_STATUSES = [
  "NOT_STARTED",
  "ELIGIBLE",
  "NOT_ELIGIBLE",
  "DISCLOSURE_REQUESTED",
  "REQUEST_DRAFTED",
  "AWAITING_CONSUMER_APPROVAL",
  "SUBMITTED",
  "RECEIPT_CAPTURED",
  "AWAITING_RESPONSE",
  "FOLLOW_UP_DUE",
  "FREEZE_CONFIRMED",
  "FREEZE_NOT_CONFIRMED",
  "MANUAL_ACTION_REQUIRED",
  "TEMPORARY_LIFT_REQUESTED",
  "TEMPORARY_LIFT_ACTIVE",
  "TEMPORARY_LIFT_EXPIRED",
  "REMOVAL_REQUESTED",
  "REMOVED",
  "ESCALATED",
  "NO_VERIFIED_FREEZE_PROCEDURE",
] as const;

export type FreezeStatus = (typeof FREEZE_STATUSES)[number];

export function isDisputeStatus(value: string): value is DisputeStatus {
  return (DISPUTE_STATUSES as readonly string[]).includes(value);
}

export function isFreezeStatus(value: string): value is FreezeStatus {
  return (FREEZE_STATUSES as readonly string[]).includes(value);
}

/** A freeze status must never be written to a dispute-status column, and vice versa. */
export function assertStatusIsolation(
  disputeStatus: DisputeStatus,
  freezeStatus: FreezeStatus,
): void {
  if (isFreezeStatus(disputeStatus as unknown as string)) {
    throw new Error("Dispute status column received a freeze status (I.6).");
  }
  if (isDisputeStatus(freezeStatus as unknown as string)) {
    throw new Error("Freeze status column received a dispute status (I.6).");
  }
}

// --- AI-agent minimum scope (I.7, Tier 1) ------------------------------

/**
 * The minimum server-side scope the AI agent holds for each task.
 * "read" is scoped to the single consumer the task is running for;
 * "write" additionally covers the records that task is allowed to
 * create (its own outputs only — never another consumer's records,
 * never a status transition outside the task's own workflow).
 * There is deliberately NO vault scope here: vault decrypt is not a
 * data scope, it is a job gate (`decryptForJob` in vault.ts allows
 * only `document_render` / `submission` jobs).
 */
export const AI_AGENT_TASK_SCOPES = {
  onboarding_render: ["read:own-consumer", "write:own-step-render"],
  extraction: ["read:own-consumer", "write:own-extraction-rows"],
  audit: ["read:own-consumer", "write:own-audit-run"],
  drafting: ["read:own-consumer", "write:own-draft-documents"],
  freeze_request: ["read:own-consumer", "write:own-freeze-request"],
  freeze_submission: ["read:own-consumer", "write:own-freeze-submission"],
  notification: ["read:own-consumer", "write:own-notification-attempt"],
} as const;

export type AiAgentTask = keyof typeof AI_AGENT_TASK_SCOPES;
export type AiAgentScope = (typeof AI_AGENT_TASK_SCOPES)[AiAgentTask][number];

/**
 * Enforce the AI agent's minimum scope in the server layer. A task
 * may use only the scopes listed for it above; anything else throws
 * before any data is touched. Call sites pass the task they are
 * running — the check is cheap, synchronous, and fail-closed.
 */
export function assertAiAgentScope(task: AiAgentTask, scope: string): void {
  const allowed = AI_AGENT_TASK_SCOPES[task] as readonly string[] | undefined;
  if (!allowed) throw new Error(`Unknown AI-agent task: ${String(task)} (I.7).`);
  if (!allowed.includes(scope)) {
    throw new Error(
      `AI-agent task "${task}" does not hold scope "${scope}" (I.7 minimum scope).`,
    );
  }
}

/** True when the task holds the scope (non-throwing form). */
export function aiAgentHasScope(task: AiAgentTask, scope: string): boolean {
  try {
    assertAiAgentScope(task, scope);
    return true;
  } catch {
    return false;
  }
}
