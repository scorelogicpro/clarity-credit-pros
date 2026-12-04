/**
 * Mode B targeted letter — Master Prompt Part III §3, §13.
 *
 * POST { consumer, bureau, bureauAddress, issueContradiction } →
 * { classification, letter, qualityGate, readiness,
 *   mailingChecklist }.
 *
 * The input contract is CONSUMER INFORMATION / BUREAU / BUREAU
 * ADDRESS / ISSUE-CONTRADICTION. The auto-classification is
 * stated first, then one mail-ready letter for the named recipient
 * in the §11.2 structure, the quality gate, and a single-envelope
 * mailing checklist. Only the supplied facts are used — no
 * account, date, or amount is added. A full SSN is rejected
 * outright; only the last four may appear.
 */

import { NextResponse } from "next/server";
import { generateModeBLetter } from "@/lib/documents/mode-b";
import type { Bureau } from "@/lib/audit/types";
import type { ConsumerProfile } from "@/lib/documents/types";
import { withJsonErrors } from "@/lib/http/json-handler";

const BUREAUS: Bureau[] = ["Experian", "Equifax", "TransUnion"];

function badRequest(message: string) {
  return NextResponse.json({ error: message }, { status: 400 });
}

export const POST = withJsonErrors(async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return badRequest("Request body must be JSON.");
  }
  const { consumer, bureau, bureauAddress, issueContradiction } = (body ?? {}) as {
    consumer?: unknown;
    bureau?: unknown;
    bureauAddress?: unknown;
    issueContradiction?: unknown;
  };
  if (typeof consumer !== "object" || consumer === null) return badRequest("consumer is required.");
  const profile = consumer as ConsumerProfile;
  if (typeof profile.legalName !== "string" || profile.legalName.trim().length === 0) {
    return badRequest("consumer.legalName is required.");
  }
  if (typeof profile.ssnLastFour !== "string" || !/^\d{4}$/.test(profile.ssnLastFour)) {
    return badRequest("consumer.ssnLastFour must be exactly four digits — never a full SSN.");
  }
  if (typeof bureau !== "string" || !BUREAUS.includes(bureau as Bureau)) {
    return badRequest("bureau must be Experian, Equifax, or TransUnion.");
  }
  if (typeof bureauAddress !== "string" || bureauAddress.trim().length === 0) {
    return badRequest("bureauAddress is required.");
  }
  if (typeof issueContradiction !== "string" || issueContradiction.trim().length === 0) {
    return badRequest("issueContradiction is required.");
  }
  if (/\b\d{3}-\d{2}-\d{4}\b/.test(issueContradiction)) {
    return badRequest("issueContradiction must not contain a full SSN — last four only.");
  }
  const result = generateModeBLetter({
    profile,
    bureau: bureau as Bureau,
    bureauAddress: bureauAddress.trim(),
    issueContradiction: issueContradiction.trim(),
  });
  return NextResponse.json({
    classification: result.classification,
    letter: result.document.body,
    recipient: result.document.recipientName,
    recipientAddress: result.document.recipientAddress,
    qualityGate: result.qualityGate,
    readiness: result.readiness,
    mailingChecklist: result.mailingChecklist,
  });
});
