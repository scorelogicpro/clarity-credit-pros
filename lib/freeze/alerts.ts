/**
 * Fraud alerts — Master Prompt Part IV Module 4 / Module 10, 15 U.S.C. § 1681c-1.
 *
 * A fraud alert is NOT a security freeze, and is never represented as
 * one. Fraud alerts under § 1681c-1 bind nationwide consumer
 * reporting agencies only. Durations are computed in code from the
 * placed date: an initial fraud alert lasts 1 year; an extended fraud
 * alert lasts 7 years and requires an identity theft report on file.
 *
 * An alert is never claimed as placed without evidence: the bureau's
 * confirmation number, effective date, and source must be stored.
 */

import { mayCite } from "@/lib/legal/authorities";
import { findAgency } from "./agencies";
import type { FraudAlert, FraudAlertType } from "./types";

let alertCounter = 0;
/**
 * Hydration: advance the id counter past the highest persisted id
 * so a record created after a restart never reuses an id (which
 * would overwrite the hydrated record in memory and upsert over
 * its Postgres row).
 */
export function __advanceCounterForHydration(minimum: number): void {
  if (minimum > alertCounter) alertCounter = minimum;
}


export function fraudAlertExpiryYears(type: FraudAlertType): number {
  return type === "initial" ? 1 : 7;
}

/** Expiry computed in code from the placed date (deterministic, I.5). */
export function fraudAlertExpiry(placedAt: string, type: FraudAlertType): string {
  const placed = new Date(placedAt);
  const expiry = new Date(placed);
  expiry.setUTCFullYear(expiry.getUTCFullYear() + fraudAlertExpiryYears(type));
  return expiry.toISOString();
}

export interface PlaceFraudAlertInput {
  consumerId: string;
  bureauId: string;
  type: FraudAlertType;
  /** Bureau confirmation number — evidence the alert was placed. */
  confirmationNumber: string;
  source: string;
  identityTheftReportOnFile: boolean;
  placedAt?: string;
}

export type PlaceFraudAlertResult =
  | { ok: true; alert: FraudAlert }
  | { ok: false; reason: string };

export function placeFraudAlert(input: PlaceFraudAlertInput): PlaceFraudAlertResult {
  const bureau = findAgency(input.bureauId);
  if (!bureau) {
    return { ok: false, reason: `No agency record exists for "${input.bureauId}".` };
  }
  if (bureau.kind !== "bureau") {
    return { ok: false, reason: `Fraud alerts under 15 U.S.C. § 1681c-1 bind nationwide consumer reporting agencies. ${bureau.legalName} is a specialty agency, and no verified fraud-alert procedure is on file for it.` };
  }
  if (!mayCite("fcra-1681c-1")) {
    return { ok: false, reason: "The fraud-alert statute is not in the verified authority library, so no alert is recorded until it is verified." };
  }
  if (!input.confirmationNumber) {
    return { ok: false, reason: "No confirmation number was supplied. A fraud alert is never claimed as placed without evidence." };
  }
  if (!input.source) {
    return { ok: false, reason: "No source was supplied for the confirmation. A fraud alert is never claimed as placed without a recorded source." };
  }
  if (input.type === "extended" && !input.identityTheftReportOnFile) {
    return { ok: false, reason: "An extended fraud alert (7 years) requires an identity theft report on file. Place an initial alert (1 year) instead, or supply the report." };
  }
  const placedAt = input.placedAt ?? new Date().toISOString();
  alertCounter += 1;
  const alert: FraudAlert = {
    id: `falert-${alertCounter.toString(16).padStart(8, "0")}`,
    consumerId: input.consumerId,
    bureauId: input.bureauId,
    type: input.type,
    placedAt,
    expiresAt: fraudAlertExpiry(placedAt, input.type),
    confirmationNumber: input.confirmationNumber,
    source: input.source,
    identityTheftReportOnFile: input.identityTheftReportOnFile,
    status: "active",
  };
  return { ok: true, alert };
}

/** Whether the alert is still active on a given date (computed, never assumed). */
export function fraudAlertStatus(alert: FraudAlert, asOf: Date = new Date()): "active" | "expired" {
  if (alert.status === "removed") return "expired";
  return new Date(alert.expiresAt) > asOf ? "active" : "expired";
}

/** Plain-language distinction, for the consumer-facing view. */
export const FRAUD_ALERT_VS_FREEZE =
  "A fraud alert tells a bureau to take extra steps to verify your identity before opening new credit. A security freeze blocks access to your file. They are different protections, and one is never described as the other.";
