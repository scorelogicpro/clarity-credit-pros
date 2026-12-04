/**
 * Staff permissions — Master Prompt I.7, VII.5, VII.6.
 *
 * Roles: Consumer · Case manager · Administrator · Compliance
 * reviewer · AI agent (Session 0). Only the three staff roles may
 * open the console. Capabilities are checked in code on every staff
 * action; the Supabase RLS policies for the Session 6 tables mirror
 * this matrix (migration 0007).
 *
 * - Case manager: view queues and cases, assign, hold, request
 *   consumer input, record corrections, resolve needs_human tasks
 *   only after a release is logged.
 * - Compliance reviewer: everything a case manager can do, plus
 *   release, reject, clear legal-review outcomes, and unmask
 *   (logged).
 * - Administrator: everything a compliance reviewer can do, plus
 *   administration (legal library, roles, two-person release).
 * - Consumer and AI agent: no console access. The AI agent role
 *   holds the minimum scope each task needs and never holds vault
 *   decrypt rights (I.7).
 */

import type { Role } from "@/lib/foundation/permissions";
import type { StaffRole } from "./types";
import { isStaffRole } from "./types";

export type StaffCapability =
  | "view_queues"
  | "view_case"
  | "assign"
  | "hold"
  | "request_input"
  | "record_correction"
  | "resolve_task"
  | "release"
  | "reject"
  | "clear_legal_review"
  | "unmask"
  | "message"
  | "record_croa"
  | "administer";

export const CAPABILITIES: Record<StaffRole, StaffCapability[]> = {
  case_manager: [
    "view_queues",
    "view_case",
    "assign",
    "hold",
    "request_input",
    "record_correction",
    "resolve_task",
    "message",
  ],
  compliance_reviewer: [
    "view_queues",
    "view_case",
    "assign",
    "hold",
    "request_input",
    "record_correction",
    "resolve_task",
    "release",
    "reject",
    "clear_legal_review",
    "unmask",
    "message",
    "record_croa",
  ],
  administrator: [
    "view_queues",
    "view_case",
    "assign",
    "hold",
    "request_input",
    "record_correction",
    "resolve_task",
    "release",
    "reject",
    "clear_legal_review",
    "unmask",
    "message",
    "record_croa",
    "administer",
  ],
};

export function can(role: Role, capability: StaffCapability): boolean {
  if (!isStaffRole(role)) return false;
  return CAPABILITIES[role].includes(capability);
}

/** Throw naming the missing capability when a staff action is not
 *  permitted for the role. */
export function requireCapability(role: Role, capability: StaffCapability): void {
  if (!isStaffRole(role)) {
    throw new Error(`Role "${role}" has no staff-console access (I.7, VII.6).`);
  }
  if (!can(role, capability)) {
    throw new Error(`Role "${role}" may not ${capability.replace(/_/g, " ")} (I.7, VII.5).`);
  }
}
