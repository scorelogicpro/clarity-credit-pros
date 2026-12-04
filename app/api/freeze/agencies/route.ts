/**
 * Freeze agencies API — Master Prompt Part IV Module 1.
 *
 * GET → the 14 Module 1 specialty agencies plus the three nationwide
 * bureaus. Every contact/procedure field that has not been verified
 * from an official source reads UNVERIFIED; nothing is invented.
 */

import { NextResponse } from "next/server";
import { ALL_AGENCIES, unverifiedFields } from "@/lib/freeze/agencies";
import { getOwnedSession, sessionRefusedResponse } from "@/lib/command-center/session-guard";
import { sessionIdFromQuery } from "@/lib/freeze/session";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";

export const GET = withJsonErrors(async function GET(request: Request) {
  await ensureHydrated();
  // Wave 3: the directory carries no consumer records, but it is
  // still a freeze route — it answers only to a known session
  // (the freeze page mints one in the background on first visit).
  // No session id → 403; an unknown session id → 404.
  const sessionId = sessionIdFromQuery(request);
  if (sessionId.length === 0) return sessionRefusedResponse();
  if (!getOwnedSession(sessionId)) {
    return NextResponse.json({ error: "Session not found." }, { status: 404 });
  }
  return NextResponse.json({
    agencies: ALL_AGENCIES.map((a) => ({
      id: a.id,
      kind: a.kind,
      legalName: a.legalName,
      parentCompany: a.parentCompany,
      affiliatedDatabases: a.affiliatedDatabases,
      freezeProcedure: a.freezeProcedure,
      legalBasis: a.legalBasis,
      verificationConfidence: a.verificationConfidence,
      lastVerificationDate: a.lastVerificationDate,
      coverageStatus: a.coverageStatus,
      unverifiedFields: unverifiedFields(a),
      freezeLink: a.freezeLink ?? null,
      consumerNote: a.consumerNote ?? null,
      acceptsFreezeLetters: a.acceptsFreezeLetters ?? a.freezeProcedure !== "none",
      freezeThrough: a.freezeThrough ?? null,
      // Contact display (F-S4-17): the stored values, which read
      // UNVERIFIED until confirmed from an official source. Website
      // and portal links are withheld while unverified — the UI
      // renders these as text labels only, never as links.
      contact: {
        officialWebsite: a.officialWebsite,
        consumerWebsite: a.consumerWebsite,
        disclosurePortal: a.disclosurePortal,
        freezePortal: a.freezePortal,
        freezeMailingAddress: a.freezeMailingAddress,
        verifiedEmail: a.verifiedEmail,
        verifiedFax: a.verifiedFax,
        verifiedTelephone: a.verifiedTelephone,
      },
    })),
    note: "Directory data only. Contact fields marked UNVERIFIED have not been confirmed from an official source; verify them before use.",
  });
});
