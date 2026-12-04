/**
 * Report-extraction status API — Pass 1, Wave 2.
 *
 * GET ?sessionId= — the wizard polls this while a real report is
 * being read. The response is exactly:
 *   { status: "idle"|"reading"|"ready"|"failed",
 *     counts: { accounts, inquiries, publicRecords } | null,
 *     failureReason: string | null,
 *     bureaus: Bureau[],
 *     unattributed: number,
 *     completedAt: string | null,
 *     partial: { startPage, endPage, reason }[] | null }
 * `completedAt` is when the last successful extraction finished
 * (null before any successful read, or on a session that predates
 * the stamp). The game plan compares it with the stored audit
 * run's createdAt (C-M5): an extraction newer than the run means
 * the plan is stale and must be rebuilt from the newer documents.
 * `partial` lists the page ranges that could not be read even after
 * a chunk repair retry, when the status is "ready" with a partial
 * read; it is null otherwise. The documents cover every other page.
 * A failed read marks NO pages unreadable — the slots carry only
 * the structural page count.
 * "idle" is reported as "idle" here (the documents page treats a
 * 404 as idle too); the wizard treats "idle" and "reading" as
 * "not ready yet". `bureaus` lists the bureaus with stored extracted
 * documents; `unattributed` is the count of items the model could
 * not attribute to a bureau in the last extraction, and
 * `unattributedItems` is the items themselves (description + reason,
 * as printed) so the audit can list them for review — the count
 * alone used to be returned while the items were dropped.
 *
 * 400 without sessionId, 404 for an unknown session. No file bytes
 * and no full identifiers ever leave the server through this route.
 */

import { NextResponse } from "next/server";
import { getSession } from "@/lib/onboarding/store";
import type { Bureau } from "@/lib/onboarding/first-look";
import { uploadProgress } from "@/lib/onboarding/upload";
import { getReadProgress } from "@/lib/onboarding/read-progress";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";

export const GET = withJsonErrors(async function GET(request: Request) {
  await ensureHydrated();
  const sessionId = new URL(request.url).searchParams.get("sessionId");
  if (!sessionId) return NextResponse.json({ error: "sessionId is required." }, { status: 400 });
  const session = getSession(sessionId);
  if (!session) return NextResponse.json({ error: "Session not found." }, { status: 404 });
  const bureaus: Bureau[] = [];
  for (const doc of session.reportDocuments ?? []) {
    if (!bureaus.includes(doc.bureau)) bureaus.push(doc.bureau);
  }
  return NextResponse.json({
    status: session.extractionStatus ?? "idle",
    counts: session.extractionCounts ?? null,
    failureReason: session.extractionFailureReason ?? null,
    bureaus,
    unattributed: session.extractionUnattributed ?? 0,
    unattributedItems: session.extractionUnattributedItems ?? [],
    completedAt: session.extractionCompletedAt ?? null,
    partial: session.extractionPartial ?? null,
    // Upload slots carry the instant-recognition detection
    // (VI.2 step 5: bureau, report date, report number, page count,
    // unreadable pages) the pipeline surfaced on the slots; the
    // wizard refreshes them from here after a read finishes.
    slots: session.uploadSlots ?? [],
    // Read-aware upload progress (defect 1, 2026-11-21, second
    // half): the wizard's Step 3 headline/count used to come from
    // the upload-time label, which the poll never refreshed — so a
    // merged file holding only Equifax showed "3 of 3 uploaded"
    // forever after the read. The poll refreshes its headline from
    // this field, which counts bureaus actually read.
    progress: uploadProgress(session),
    // Live page-by-page reading progress (2026-11-22): drives the
    // progress bar. Null when nothing is being read in this process.
    readProgress: getReadProgress(session.id),
  });
});
