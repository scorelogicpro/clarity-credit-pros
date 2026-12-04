/**
 * Administration — Master Prompt Part VII.5.
 *
 * - Legal authority library: add, verify, date-stamp, or retire a
 *   provision or case. Only verified rows are citable (mayCite).
 * - Agency intelligence database: Module 1 fields, verification
 *   history, UNVERIFIED flags, re-verification schedule.
 * - Upload walkthrough content: VI.2 steps with last-verified dates.
 * - Bureau and furnisher addresses: source and verification date
 *   for each.
 * - Notification templates: within the VI.7 rules.
 * - Fixture runner: run Part VIII, view scored results.
 * - Roles and permissions.
 *
 * Administration is administrator-only. Every admin change is
 * audit-logged with the administrator's ID. Changes are LOCAL-ONLY
 * in Session 6 (in-memory); the library rows themselves are the
 * Session 0 seed until Supabase is connected.
 */

import fs from "fs";
import path from "path";
import { ALL_AGENCIES, unverifiedFields } from "@/lib/freeze/agencies";
import { LEGAL_AUTHORITIES, mayCite, type LegalAuthority } from "@/lib/legal/authorities";
import { listWalkthroughSteps, updateWalkthroughStep } from "@/lib/onboarding/walkthrough";
import { runAllFixtures, type FixtureManifest } from "@/lib/fixture-runner/runner";
import { CAPABILITIES, requireCapability, type StaffCapability } from "./permissions";
import { getStaffActivityLog, logStaffActivity } from "./store";
import { listAgencyVerificationHistory, recordAgencyVerification } from "./agency-history";
import { listRecipientAddresses, recordBureauAddressVerification, recordFurnisherAddress } from "./addresses";
import { listNotificationTemplates, updateNotificationTemplate } from "./templates";
import type { AdminView, StaffMember } from "./types";
import type { Bureau } from "@/lib/audit/types";

export function buildAdminView(): AdminView {
  return {
    authorities: LEGAL_AUTHORITIES.map((a) => ({
      id: a.id,
      citation: a.citation,
      verified: a.verified,
      verificationDate: a.verificationDate,
    })),
    agencies: ALL_AGENCIES.map((a) => ({
      id: a.id,
      name: a.legalName,
      unverifiedFields: unverifiedFields(a),
      // UNVERIFIED fields are due for verification now; a verified
      // agency is re-verified on the Session 4 schedule (no stored
      // verification date exists, so the due date is not invented).
      reVerificationDue: unverifiedFields(a).length > 0 ? "now — UNVERIFIED fields outstanding" : "not recorded",
      // S6-32: the verification history (date, source, verifier,
      // outcome) — empty where no event has been recorded.
      verificationHistory: listAgencyVerificationHistory(a.id).map((e) => ({
        date: e.date,
        source: e.source,
        verifierId: e.verifierId,
        outcome: e.outcome,
        fields: e.fields,
      })),
    })),
    // S6-33: the stored, admin-editable walkthrough steps (Tier 4
    // content) with a recorded last-verified date per step.
    walkthroughSteps: listWalkthroughSteps().map((s) => ({
      step: s.title,
      lastVerified: s.lastVerified,
      title: s.title,
      body: s.body,
      verified: s.verified,
      verificationSource: s.verificationSource,
    })),
    // S6-34: bureau + furnisher addresses, each with source and
    // verification date — a stored list, not documents alone.
    recipientAddresses: listRecipientAddresses(),
    // S6-35: real template text per event kind, VI.7-validated.
    notificationTemplates: listNotificationTemplates(),
    fixtureRunAvailable: true,
    roles: (
      (Object.keys(CAPABILITIES) as (keyof typeof CAPABILITIES)[]).map((role) => ({
        role: role as string,
        consoleAccess: true,
        capabilities: CAPABILITIES[role] as StaffCapability[],
      })) as { role: string; consoleAccess: boolean; capabilities: StaffCapability[] }[]
    ).concat([
      { role: "consumer", consoleAccess: false, capabilities: [] },
      { role: "ai_agent", consoleAccess: false, capabilities: [] },
    ]),
  };
}

/** Add a legal authority row. New rows start UNVERIFIED and are not
 *  citable until a compliance reviewer or administrator verifies
 *  them against a current authoritative source. */
export function addAuthority(input: Omit<LegalAuthority, "verified" | "verificationDate">, admin: StaffMember): LegalAuthority {
  requireCapability(admin.role, "administer");
  if (LEGAL_AUTHORITIES.some((a) => a.id === input.id)) {
    throw new Error(`Authority ${input.id} already exists.`);
  }
  const row: LegalAuthority = { ...input, verified: false, verificationDate: null };
  LEGAL_AUTHORITIES.push(row);
  logStaffActivity({
    consumerId: null,
    actor: admin.id,
    action: "authority_added",
    sourceRecord: row.id,
    targetRecord: row.id,
    detail: `Authority ${row.citation} added by ${admin.name} (${admin.id}). Unverified — not citable until verified.`,
  });
  return row;
}

/** Verify a row against a current authoritative source and
 *  date-stamp it. Only then is it citable (mayCite). */
export function verifyAuthority(id: string, admin: StaffMember, verificationDate: string): LegalAuthority {
  requireCapability(admin.role, "administer");
  const row = LEGAL_AUTHORITIES.find((a) => a.id === id);
  if (!row) throw new Error(`No authority ${id}.`);
  row.verified = true;
  row.verificationDate = verificationDate;
  logStaffActivity({
    consumerId: null,
    actor: admin.id,
    action: "authority_verified",
    sourceRecord: id,
    targetRecord: id,
    detail: `Authority ${row.citation} verified by ${admin.name} (${admin.id}) on ${verificationDate}. Now citable.`,
  });
  return row;
}

/** Retire a row. A retired row is unverified and no longer citable. */
export function retireAuthority(id: string, admin: StaffMember, reason: string): LegalAuthority {
  requireCapability(admin.role, "administer");
  const row = LEGAL_AUTHORITIES.find((a) => a.id === id);
  if (!row) throw new Error(`No authority ${id}.`);
  if (!reason || reason.trim().length === 0) throw new Error("Retiring an authority requires a reason.");
  row.verified = false;
  row.note = `Retired: ${reason.trim()}`;
  logStaffActivity({
    consumerId: null,
    actor: admin.id,
    action: "authority_retired",
    sourceRecord: id,
    targetRecord: id,
    detail: `Authority ${row.citation} retired by ${admin.name} (${admin.id}): ${reason.trim()}. No longer citable.`,
  });
  return row;
}

/** Whether the row may be cited (verified rows only). */
export function authorityCitable(id: string): boolean {
  return mayCite(id);
}

/** S6-33: edit one upload-walkthrough step (administrator only).
 *  Editing the text without a fresh verification date clears the
 *  step's verified flag (see lib/onboarding/walkthrough.ts). */
export function editWalkthroughStep(
  index: number,
  input: { title?: string; body?: string; verificationSource?: string; lastVerified?: string | null },
  admin: StaffMember,
) {
  requireCapability(admin.role, "administer");
  const step = updateWalkthroughStep(index, input);
  logStaffActivity({
    consumerId: null,
    actor: admin.id,
    action: "walkthrough_step_updated",
    sourceRecord: `walkthrough:${index}`,
    targetRecord: `walkthrough:${index}`,
    detail: `Walkthrough step ${index} updated by ${admin.name} (${admin.id}): "${step.title}" (verified: ${step.verified}, last verified: ${step.lastVerified ?? "never"}).`,
  });
  return step;
}

/** S6-32: record one agency verification event (administrator
 *  only). The date, source, and outcome are the administrator's
 *  record of a real verification — never invented. */
export function recordAgencyVerificationEvent(
  input: { agencyId: string; date: string; source: string; outcome: "verified" | "unverified" | "failed"; fields: string[] },
  admin: StaffMember,
) {
  return recordAgencyVerification({ ...input, staff: admin });
}

/** S6-34: record that a bureau address was verified against its
 *  source (administrator only). */
export function verifyBureauAddress(
  input: { bureau: Bureau; verificationDate: string; source: string },
  admin: StaffMember,
) {
  return recordBureauAddressVerification({ ...input, staff: admin });
}

/** S6-34: record a furnisher address with its source and
 *  verification date (administrator only). */
export function addFurnisherAddress(
  input: { name: string; address: string; source: string; verificationDate: string | null },
  admin: StaffMember,
) {
  return recordFurnisherAddress({ ...input, staff: admin });
}

/** S6-35: edit one notification template (administrator only).
 *  The new text is validated against VI.7; a failing edit is
 *  refused and the stored template is unchanged. */
export function editNotificationTemplate(
  input: { eventKind: Parameters<typeof updateNotificationTemplate>[0]["eventKind"]; body: string; preview: string },
  admin: StaffMember,
) {
  return updateNotificationTemplate({ ...input, staff: admin });
}

/** Run the Part VIII fixture runner over the stored synthetic
 *  placeholder manifests (Session 0 scope). Real redacted fixtures
 *  are still Awaiting Integration; the runner reports NOT_RUN for
 *  anything the placeholders cannot prove. */
export function runFixtureSuite(reviewerConfirmed: boolean) {
  const dir = path.resolve(process.cwd(), "fixtures/synthetic");
  const manifests: FixtureManifest[] = [];
  for (const file of fs.readdirSync(dir).sort()) {
    if (!file.endsWith(".json")) continue;
    const parsed = JSON.parse(fs.readFileSync(path.join(dir, file), "utf-8")) as FixtureManifest;
    manifests.push(parsed);
  }
  const results = runAllFixtures(manifests, reviewerConfirmed);
  logStaffActivity({
    consumerId: null,
    actor: "staff_console",
    action: "fixture_suite_run",
    sourceRecord: "part-viii",
    targetRecord: "part-viii",
    detail: `Fixture suite run over ${results.length} manifests (reviewerConfirmed=${reviewerConfirmed}).`,
  });
  return { manifests: manifests.length, results };
}

export function getAdminActivityLog() {
  return getStaffActivityLog();
}
