/**
 * Draft documents API — Master Prompt Part III §11, §14.
 *
 * POST { auditRunId, setId, profile, identityEnclosures,
 *        furnisherChecks?, furnisherCheckAnswers?,
 *        collectorValidationNoticeDates?, collectorAddresses?,
 *        todayIso?, notarizeAffidavit? } → drafts every applicable document from
 * the current confirmation set (only confirmed / face-of-report
 * findings), runs the §14 quality gate on each, and opens the
 * tracking log. Unconfirmed and "Not sure" items produce nothing.
 *
 * furnisherCheckAnswers are the consumer's raw answers to the
 * § 1022.43 check questions (one per finding, from the documents
 * page): the route validates them strictly — the finding must be in
 * this run, the furnisher name must be non-empty, the dispute
 * address must be a non-empty string, the six answers must be
 * booleans, and an exception must be null or one of the six
 * recognised § 1022.43 exceptions — then records the check with
 * recordFurnisherCheck. A check that does not apply never produces
 * a Doc G letter; the draft result's `skipped` list carries the
 * reason. An invalid answer is a 400, never a silently dropped
 * check. Answers override a supplied furnisherChecks entry for the
 * same finding: the answers are the consumer's latest word.
 *
 * POST { auditRunId, setId, sessionId, identityEnclosures, ... } →
 * the same, but the ConsumerProfile is built SERVER-SIDE from the
 * onboarding session's stored contact (legalName = mailing first +
 * last name, mailing street/city/state/zip, phone, email,
 * dateOfBirth, ssnLastFour) and the session's upload records
 * (report numbers, masked to last four). The SSN last four is never
 * returned to the browser: it is read from the stored session and
 * used only to build the letter header server-side. If the stored
 * contact is incomplete (missing date of birth, SSN last four, or
 * mailing name/address), the route returns 400 telling the consumer
 * to add them in onboarding — values are never invented. The
 * { profile } path is demo-only (FA-002): it drafts only when the
 * audit run belongs to the demo consumer ("synthetic-consumer",
 * synthetic data only); a real run without its owning session is
 * refused with 403.
 */

import { NextResponse } from "next/server";
import { getAudit } from "@/lib/audit/store";
import { draftPackage, findingAwaitingRelease } from "@/lib/documents/engine";
import { FURNISHER_CHECK_EXCEPTIONS } from "@/lib/documents/furnisher-check";
import type { FurnisherCheckAnswers } from "@/lib/documents/furnisher-check";
import { recordFurnisherCheck } from "@/lib/documents/furnisher";
import { getConfirmationSet, saveFurnisherCheck } from "@/lib/documents/store";
import { profileFromSession } from "@/lib/documents/profile-from-session";
import type { FurnisherCheck } from "@/lib/documents/types";
import type { ConsumerProfile } from "@/lib/documents/types";
import { mailingInstructions } from "@/lib/documents/mailing";
import { getSession } from "@/lib/onboarding/store";
import { isDemoConsumerId, sessionOwnsRecord, sessionRefusedResponse } from "@/lib/command-center/session-guard";
import { checkRateLimit } from "@/lib/http/rate-limit";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";

function badRequest(message: string) {
  return NextResponse.json({ error: message }, { status: 400 });
}

export const POST = withJsonErrors(async function POST(request: Request) {
  // FA-006: drafting is model-backed compute on a stored audit, so
  // the route is rate-limited before any work is done.
  const limited = checkRateLimit(request, "sensitiveWrite");
  if (limited) return limited;
  await ensureHydrated();
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return badRequest("Request body must be JSON.");
  }
  const {
    auditRunId,
    setId,
    profile,
    sessionId,
    identityEnclosures,
    identityImageKeys,
    furnisherChecks,
    furnisherCheckAnswers,
    collectorValidationNoticeDates,
    collectorAddresses,
    todayIso,
    notarizeAffidavit,
  } = (body ?? {}) as {
    auditRunId?: unknown;
    setId?: unknown;
    profile?: unknown;
    sessionId?: unknown;
    identityEnclosures?: unknown;
    identityImageKeys?: unknown;
    furnisherChecks?: unknown;
    furnisherCheckAnswers?: unknown;
    collectorValidationNoticeDates?: unknown;
    collectorAddresses?: unknown;
    todayIso?: unknown;
    notarizeAffidavit?: unknown;
  };
  if (typeof auditRunId !== "string" || auditRunId.length === 0) return badRequest("auditRunId is required.");
  if (typeof setId !== "string" || setId.length === 0) return badRequest("setId is required.");
  // FA-002: the run is loaded before any profile is trusted, so
  // the run's owner is the authority for the whole call. A
  // sessionId must own the run; without one, only the demo
  // consumer's runs may be drafted from a caller-supplied profile
  // (the FX-01 demo path — synthetic data only). Any other
  // no-session call is refused with 403, even with a complete
  // profile: the old code drafted letters from any run id for any
  // invented name and address.
  const run = getAudit(auditRunId);
  if (!run) return NextResponse.json({ error: `No audit run ${auditRunId}. Run the audit first.` }, { status: 404 });
  const set = getConfirmationSet(setId);
  if (!set) return NextResponse.json({ error: `No confirmation set ${setId}.` }, { status: 404 });
  let resolvedProfile: ConsumerProfile;
  if (typeof sessionId === "string" && sessionId.length > 0) {
    // Real path: the profile is built server-side from the stored
    // session contact. A supplied { profile } is ignored when a
    // sessionId is present — the session is the source of truth.
    const session = getSession(sessionId);
    if (!session) return NextResponse.json({ error: `No onboarding session ${sessionId}.` }, { status: 404 });
    if (!sessionOwnsRecord(sessionId, run.consumerId)) return sessionRefusedResponse();
    const built = profileFromSession(session);
    if ("error" in built) return badRequest(built.error);
    resolvedProfile = built.profile;
  } else {
    if (!isDemoConsumerId(run.consumerId)) return sessionRefusedResponse();
    if (typeof profile !== "object" || profile === null) return badRequest("profile is required.");
    resolvedProfile = profile as ConsumerProfile;
  }
  const enclosures = identityEnclosures as { photoId?: unknown; proofOfAddress?: unknown };
  if (typeof enclosures?.photoId !== "boolean" || typeof enclosures?.proofOfAddress !== "boolean") {
    return badRequest("identityEnclosures must state photoId and proofOfAddress as booleans.");
  }
  // S3-04b: attestation alone never makes a letter MAIL-READY.
  // When an enclosure is claimed supplied, the S3 key of the
  // consumer's actual uploaded image must come with it — a
  // checkbox without the image is a 400, not a silent pass.
  const imageKeys = identityImageKeys as { photoId?: unknown; proofOfAddress?: unknown } | undefined;
  const resolvedImageKeys = {
    photoId: typeof imageKeys?.photoId === "string" && imageKeys.photoId.length > 0 ? imageKeys.photoId : null,
    proofOfAddress: typeof imageKeys?.proofOfAddress === "string" && imageKeys.proofOfAddress.length > 0 ? imageKeys.proofOfAddress : null,
  };
  if (enclosures.photoId === true && !resolvedImageKeys.photoId) {
    return badRequest("photoId is claimed supplied but no uploaded photo ID image key was provided — upload the image first.");
  }
  if (enclosures.proofOfAddress === true && !resolvedImageKeys.proofOfAddress) {
    return badRequest("proofOfAddress is claimed supplied but no uploaded proof-of-address image key was provided — upload the image first.");
  }
  const checks = new Map<string, FurnisherCheck>();
  if (Array.isArray(furnisherChecks)) {
    // S6-26: a check supplied with the draft is persisted too, so
    // the compliance view can show its outcome — a supplied check
    // that was never recorded anywhere else still counts.
    for (const c of furnisherChecks as FurnisherCheck[]) {
      checks.set(c.findingId, c);
      saveFurnisherCheck(c);
    }
  }
  // Raw § 1022.43 answers from the documents page: validate strictly
  // and record server-side, so the recorded check and the drafted
  // Doc G always come from the same rule (evaluateFurnisherCheck).
  // A bad answer is a 400 — it is never silently dropped, because a
  // dropped check would silently lose the consumer's furnisher
  // letter, and a malformed one could produce a letter that does not
  // apply.
  if (furnisherCheckAnswers !== undefined) {
    if (!Array.isArray(furnisherCheckAnswers)) {
      return badRequest("Furnisher check answers must be an array.");
    }
    const booleanFields = [
      "coveredSubject",
      "sentToDesignatedAddress",
      "identifiesAccount",
      "identifiesDisputedInformation",
      "statesBasis",
      "includesSupportingDocumentation",
    ] as const;
    for (const raw of furnisherCheckAnswers as Record<string, unknown>[]) {
      if (typeof raw !== "object" || raw === null) return badRequest("Each furnisher check answer must be an object.");
      const findingId = raw.findingId;
      if (typeof findingId !== "string" || findingId.length === 0) {
        return badRequest("Each furnisher check answer must name a findingId.");
      }
      const finding = run.findings.find((f) => f.id === findingId);
      if (!finding) return badRequest(`Furnisher check answer names finding ${findingId}, which is not in this audit run.`);
      const furnisherName = raw.furnisherName;
      if (typeof furnisherName !== "string" || furnisherName.trim().length === 0) {
        return badRequest(`Furnisher check for ${findingId} must name the furnisher.`);
      }
      const furnisherAddress = raw.furnisherAddress;
      if (typeof furnisherAddress !== "string" || furnisherAddress.trim().length === 0) {
        return badRequest(`Furnisher check for ${findingId} must name the furnisher's dispute address — a letter cannot be addressed without one.`);
      }
      for (const field of booleanFields) {
        if (typeof raw[field] !== "boolean") {
          return badRequest(`Furnisher check for ${findingId} must answer ${field} as true or false.`);
        }
      }
      const exceptionApplies = raw.exceptionApplies ?? null;
      if (exceptionApplies !== null && (typeof exceptionApplies !== "string" || !FURNISHER_CHECK_EXCEPTIONS.includes(exceptionApplies))) {
        return badRequest(`Furnisher check for ${findingId} names an exception that § 1022.43 does not recognise.`);
      }
      const answers: FurnisherCheckAnswers = {
        furnisherName: furnisherName.trim(),
        furnisherAddress: furnisherAddress.trim(),
        coveredSubject: raw.coveredSubject as boolean,
        sentToDesignatedAddress: raw.sentToDesignatedAddress as boolean,
        identifiesAccount: raw.identifiesAccount as boolean,
        identifiesDisputedInformation: raw.identifiesDisputedInformation as boolean,
        statesBasis: raw.statesBasis as boolean,
        includesSupportingDocumentation: raw.includesSupportingDocumentation as boolean,
        exceptionApplies: exceptionApplies as string | null,
      };
      checks.set(findingId, recordFurnisherCheck({ finding, ...answers }));
    }
  }
  const collectorDates = new Map<string, string>();
  if (collectorValidationNoticeDates && typeof collectorValidationNoticeDates === "object") {
    for (const [k, v] of Object.entries(collectorValidationNoticeDates as Record<string, unknown>)) {
      // The date drives the § 1692g 30-day window in the Doc H letter
      // (collectorWindow computes days from it), and a malformed date
      // would silently produce an "outside window" letter with "NaN
      // days ago" in the body. Reject it here with a 400 instead of
      // letting a bad date through: strict YYYY-MM-DD and a real
      // calendar date (the round-trip check rejects 2026-02-30, which
      // Date would otherwise roll over to March 2).
      if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) {
        return badRequest(`Validation notice date for ${k} must be a date (YYYY-MM-DD).`);
      }
      const parsed = new Date(`${v}T00:00:00Z`);
      if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== v) {
        return badRequest(`Validation notice date for ${k} is not a real calendar date.`);
      }
      collectorDates.set(k, v);
    }
  }
  // Consumer-confirmed collector dispute addresses for Doc H (§11.1,
  // the Doc G pattern): the address shown on the validation notice,
  // report, or statement, confirmed or corrected by the consumer.
  // A blank address is not an entry — the engine then falls back to
  // the address printed on the report, and holds the letter when the
  // report shows none either. A non-string value is a 400.
  const collectorAddressMap = new Map<string, string>();
  if (collectorAddresses !== undefined && collectorAddresses !== null) {
    if (typeof collectorAddresses !== "object" || Array.isArray(collectorAddresses)) {
      return badRequest("collectorAddresses must be an object of finding id to address.");
    }
    for (const [k, v] of Object.entries(collectorAddresses as Record<string, unknown>)) {
      if (typeof v !== "string") {
        return badRequest(`Collector address for ${k} must be a string.`);
      }
      if (v.trim().length > 0) collectorAddressMap.set(k, v.trim());
    }
  }
  try {
    const result = draftPackage({
      run,
      // Unreleased low-confidence findings wait for staff review
      // outside the letters; everything else goes out now.
      awaitingRelease: findingAwaitingRelease,
      confirmationSet: set,
      profile: resolvedProfile,
      identityEnclosures: { photoId: enclosures.photoId as boolean, proofOfAddress: enclosures.proofOfAddress as boolean },
      identityImageKeys: resolvedImageKeys,
      furnisherChecks: checks,
      collectorValidationNoticeDates: collectorDates,
      collectorAddresses: collectorAddressMap,
      todayIso: typeof todayIso === "string" ? todayIso : undefined,
      notarizeAffidavit: notarizeAffidavit === true,
    });
    return NextResponse.json({
      documents: result.documents.map((d) => ({
        id: d.id,
        letter: d.letter,
        title: d.title,
        bureau: d.bureau,
        recipient: d.recipientName,
        readiness: d.readiness,
        qualityGate: d.qualityGate,
        findingIds: d.findingIds,
      })),
      heldOut: result.heldOut,
      skipped: result.skipped,
      trackingLogId: result.trackingLog.id,
      escalationStrategy: result.escalationStrategy,
      mailingInstructions: mailingInstructions(),
    });
  } catch (err) {
    return badRequest(err instanceof Error ? err.message : String(err));
  }
});
