/**
 * Forced Phase 1 (e) — activity-log routing root cause.
 *
 * The live service reported, on every restart, "8 entr(ies) could
 * not be routed to a log (unknown action or missing app_id)".
 *
 * Root cause: hydration routed activity_log rows purely by action
 * name against ACTIVITY_LOG_ACTIONS, a hand-maintained set that had
 * drifted from the actual log() call sites. Twelve actions were
 * logged and mirrored but never listed, so every row carrying one
 * was silently skipped on every hydration. The fix is structural:
 * routing now reads the row's own app_id prefix ("<log>:<entry
 * id>", written by the mirror itself) first, with the action map
 * only as the fallback for rows whose app_id is missing.
 *
 * These tests reproduce the old failure (rows with the missing
 * actions, routed by action alone, came back unroutable) and prove
 * the fix: the same rows now route, and a row with an action nobody
 * has ever listed still routes via its app_id prefix.
 *
 * Synthetic data only; no live rows are read.
 */

import { describe, it, expect } from "vitest";
import {
  ACTIVITY_LOG_ACTIONS,
  activityLogNameForAction,
  activityLogNameForRow,
  type ActivityLogName,
} from "@/lib/integrations/activity-log";

/** The actions that were logged + mirrored but missing from the
 *  routing map — one per call site that emitted them. On the
 *  unfixed code every one of these returned null from
 *  activityLogNameForAction. */
const PREVIOUSLY_UNROUTABLE: { action: string; log: ActivityLogName }[] = [
  // lib/documents/engine.ts
  { action: "document_regenerated", log: "documents" },
  { action: "document_removed", log: "documents" },
  { action: "tracking_log_opened", log: "documents" },
  // lib/command-center/notifications.ts (every flush)
  { action: "notification_flush", log: "command-center" },
  // lib/staff/addresses.ts
  { action: "bureau_address_verified", log: "staff" },
  { action: "furnisher_address_recorded", log: "staff" },
  // lib/staff/admin.ts
  { action: "walkthrough_step_updated", log: "staff" },
  // lib/staff/agency-history.ts
  { action: "agency_verification_recorded", log: "staff" },
  // lib/staff/croa.ts
  { action: "croa_checkpoint_recorded", log: "staff" },
  // lib/staff/messages.ts
  { action: "staff_message_sent", log: "staff" },
  // lib/staff/store.ts
  { action: "item_assigned", log: "staff" },
  // lib/staff/templates.ts
  { action: "notification_template_updated", log: "staff" },
];

/** The Phase D routing loop in lib/integrations/hydration.ts,
 *  reduced to the routing decision: count rows it cannot route. */
function countUnroutable(rows: Record<string, unknown>[]): number {
  let unknown = 0;
  for (const row of rows) {
    if (!activityLogNameForRow(row)) unknown += 1;
  }
  return unknown;
}

describe("activity-log routing — previously dropped actions", () => {
  it("every action the engines actually log is in the routing map", () => {
    for (const { action, log } of PREVIOUSLY_UNROUTABLE) {
      expect(ACTIVITY_LOG_ACTIONS[log].has(action)).toBe(true);
      expect(activityLogNameForAction(action)).toBe(log);
    }
  });

  it("the old failure, replayed: 8 live-shaped rows with the missing actions now route (0 unknown)", () => {
    // Eight rows shaped like the live ones behind the diagnostic:
    // mirrored rows (app_id "<log>:<entry id>") carrying actions
    // the old map did not know.
    const rows: Record<string, unknown>[] = [
      { app_id: "documents:audit-1", action: "document_regenerated" },
      { app_id: "documents:audit-2", action: "document_removed" },
      { app_id: "documents:audit-3", action: "tracking_log_opened" },
      { app_id: "command-center:audit-1", action: "notification_flush" },
      { app_id: "command-center:audit-2", action: "notification_flush" },
      { app_id: "staff:audit-1", action: "croa_checkpoint_recorded" },
      { app_id: "staff:audit-2", action: "item_assigned" },
      { app_id: "staff:audit-3", action: "bureau_address_verified" },
    ];
    expect(countUnroutable(rows)).toBe(0);
    expect(rows.map((r) => activityLogNameForRow(r))).toEqual([
      "documents",
      "documents",
      "documents",
      "command-center",
      "command-center",
      "staff",
      "staff",
      "staff",
    ]);
  });

  it("a row with an action nobody has listed still routes via its app_id prefix", () => {
    // This is the structural part of the fix: the next action a
    // log() call site adds must not drop rows while the map
    // catches up. On the unfixed code this returned null.
    expect(
      activityLogNameForRow({ app_id: "freeze:audit-9", action: "some_future_freeze_action" }),
    ).toBe("freeze");
    expect(
      activityLogNameForRow({ app_id: "onboarding:audit-4", action: "some_future_onboarding_action" }),
    ).toBe("onboarding");
  });

  it("a row with no usable app_id falls back to the action map", () => {
    expect(activityLogNameForRow({ action: "document_signed" })).toBe("documents");
    expect(activityLogNameForRow({ app_id: "", action: "notification_flush" })).toBe("command-center");
    expect(activityLogNameForRow({ app_id: null, action: "freeze-confirmed" })).toBe("freeze");
  });

  it("a row with neither a usable prefix nor a known action is still unroutable, not misrouted", () => {
    expect(activityLogNameForRow({})).toBeNull();
    expect(activityLogNameForRow({ app_id: "", action: "" })).toBeNull();
    expect(activityLogNameForRow({ app_id: "not-a-log:audit-1", action: "never_seen_action" })).toBeNull();
    expect(activityLogNameForRow({ app_id: null, action: "never_seen_action" })).toBeNull();
  });
});
