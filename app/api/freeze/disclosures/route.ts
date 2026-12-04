/**
 * Disclosure API — Master Prompt Part IV Module 5.
 *
 * POST { action: "request", consumerId, agencyId, deliveryMethod } →
 * records a disclosure request.
 * POST { action: "analyze", consumerId, agencyId, ...findings,
 *        noFileExists, disclosureRequestId?, freezeStillNecessary? } →
 * analyses a returned disclosure into Engine 2 leads. An absence of
 * a consumer file is never a confirmed freeze. The no-file outcome
 * and the still-necessary determination are persisted onto the
 * disclosure request when one is named (F-S4-08), and the leads are
 * written into the Engine 2 discrepancy register (F-S4-09).
 */

import { NextResponse } from "next/server";
import { analyzeDisclosure, recordDisclosureReceipt, requestDisclosure } from "@/lib/freeze/disclosure";
import { writeDisclosureLeadsToRegister } from "@/lib/freeze/disclosure-leads";
import { freezeRecordSessionRefusal, freezeSessionRefusal, sessionIdFromBody, sessionIdFromQuery } from "@/lib/freeze/session";
import { getDisclosureRequest, listDisclosureRequests, saveDisclosureRequest } from "@/lib/freeze/store";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";

function badRequest(message: string) {
  return NextResponse.json({ error: message }, { status: 400 });
}

/** C4 (freeze audit, wave 4): the page lists the consumer's
 *  recorded disclosure requests, so the optional per-agency
 *  disclosure step shows what was already requested. */
export const GET = withJsonErrors(async function GET(request: Request) {
  await ensureHydrated();
  const consumerId = new URL(request.url).searchParams.get("consumerId");
  if (!consumerId) return badRequest("consumerId query parameter is required.");
  const refusal = freezeSessionRefusal(sessionIdFromQuery(request), consumerId);
  if (refusal) return refusal;
  return NextResponse.json({
    disclosures: listDisclosureRequests().filter((d) => d.consumerId === consumerId),
  });
});

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

export const POST = withJsonErrors(async function POST(request: Request) {
  await ensureHydrated();
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return badRequest("Request body must be JSON.");
  }
  const b = (body ?? {}) as Record<string, unknown>;
  if (b.action === "request") {
    if (typeof b.consumerId !== "string" || b.consumerId.length === 0) return badRequest("consumerId is required.");
    // Wave 3: a disclosure is requested only for the owning session's consumer.
    const requestRefusal = freezeSessionRefusal(sessionIdFromBody(b), b.consumerId);
    if (requestRefusal) return requestRefusal;
    if (typeof b.agencyId !== "string" || b.agencyId.length === 0) return badRequest("agencyId is required.");
    if (typeof b.deliveryMethod !== "string" || b.deliveryMethod.length === 0) return badRequest("deliveryMethod is required.");
    const disclosure = requestDisclosure({
      consumerId: b.consumerId,
      agencyId: b.agencyId,
      deliveryMethod: b.deliveryMethod,
    });
    saveDisclosureRequest(disclosure);
    return NextResponse.json({ disclosure });
  }
  if (b.action === "analyze") {
    if (typeof b.consumerId !== "string" || b.consumerId.length === 0) return badRequest("consumerId is required.");
    // Wave 3: an analysis writes leads for the owning session's
    // consumer only.
    const analyzeRefusal = freezeSessionRefusal(sessionIdFromBody(b), b.consumerId);
    if (analyzeRefusal) return analyzeRefusal;
    if (typeof b.agencyId !== "string" || b.agencyId.length === 0) return badRequest("agencyId is required.");
    const leads = analyzeDisclosure({
      consumerId: b.consumerId,
      agencyId: b.agencyId,
      unknownAccounts: stringList(b.unknownAccounts),
      unrecognizedAddresses: stringList(b.unrecognizedAddresses),
      incorrectPersonalInformation: stringList(b.incorrectPersonalInformation),
      fraudulentInquiries: stringList(b.fraudulentInquiries),
      identityVerificationDiscrepancies: stringList(b.identityVerificationDiscrepancies),
      unrecognizedBankingRelationships: stringList(b.unrecognizedBankingRelationships),
      suspiciousRentalInformation: stringList(b.suspiciousRentalInformation),
      potentialIdentityTheftIndicators: stringList(b.potentialIdentityTheftIndicators),
      noFileExists: b.noFileExists === true,
    });
    // F-S4-08: persist the no-file outcome and the still-necessary
    // determination onto the named disclosure request.
    let disclosure = null;
    if (typeof b.disclosureRequestId === "string" && b.disclosureRequestId.length > 0) {
      const existing = getDisclosureRequest(b.disclosureRequestId);
      if (!existing) return badRequest(`No disclosure request exists with id "${b.disclosureRequestId}".`);
      // B7 (freeze audit, wave 3): the named disclosure request is
      // loaded first, then its owning session is required — an
      // analysis for another consumer's disclosure is refused even
      // when the caller names the right consumer id.
      const recordRefusal = freezeRecordSessionRefusal(sessionIdFromBody(b), existing.consumerId);
      if (recordRefusal) return recordRefusal;
      disclosure = recordDisclosureReceipt(existing, {
        noFileExists: b.noFileExists === true,
        freezeStillNecessary: typeof b.freezeStillNecessary === "boolean" ? b.freezeStillNecessary : undefined,
      });
      saveDisclosureRequest(disclosure);
    }
    // F-S4-09: write the leads into the Engine 2 discrepancy
    // register, labelled with the specialty agency as the reporting
    // source. Without an audit run there is nowhere to write them;
    // the response says so instead of inventing a run.
    const registerWrite = writeDisclosureLeadsToRegister({ consumerId: b.consumerId, leads });
    return NextResponse.json({
      leads,
      disclosure,
      registerWrite,
      note: "Leads for the audit engine, labelled with the specialty agency as the reporting source. They pass through §6.9 classification and §7 confirmation like any other lead.",
    });
  }
  return badRequest('action must be "request" or "analyze".');
});
