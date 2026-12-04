/**
 * Staff model-call site — Master Prompt I.12, I.5.
 *
 * Single server-side model-call site for the staff console, in the
 * same pattern as Sessions 1–5. Anthropic is NOT_CONFIGURED, so it
 * always returns NOT_CONFIGURED and makes no call. Staff review
 * decisions are deterministic rules in code; a model never releases,
 * rejects, or approves anything.
 */

export type StaffModelStatus = { status: "NOT_CONFIGURED"; modelCalls: 0 };

export function attemptStaffModelCall(_task: string): StaffModelStatus {
  return { status: "NOT_CONFIGURED", modelCalls: 0 };
}

export function staffModelStatus(): StaffModelStatus {
  return attemptStaffModelCall("staff");
}
