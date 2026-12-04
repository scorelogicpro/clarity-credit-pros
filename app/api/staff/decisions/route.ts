/**
 * Staff decisions API — Master Prompt Part VII.2, VII.6, tests 31/32.
 *
 * POST /api/staff/decisions { action, itemKey, ... } → the
 * recorded decision. The actor is the signed-in staff member
 * (Phase 2, item 5) — never a staffId in the body on the session
 * path. On the interim token path (FA-013) the body staffId names
 * the actor, exactly as the interim control did. Actions:
 * - release: release one item (compliance reviewer / administrator).
 * - reject: reject with a required reason; a document returns to
 *   drafting with the reason stored.
 * - hold: hold one item.
 * - legal_review: mark an item ADDITIONAL LEGAL REVIEW REQUIRED.
 * - correction: record a correction at the fact/finding/authority.
 *   The body carries a structured `correction` object —
 *   { findingId, target, field?, value, action? } — which is applied
 *   to the underlying record. A free-text note is refused: it names
 *   no record and no value, so it cannot correct anything.
 * - request_input: create a confirmation card for the consumer.
 * - resolve_task: resolve a needs_human task (refused until a
 *   release for the task is logged — test 31).
 * - assign: assign a queue item to a staff member.
 * - release_document / reject_document: document-level release and
 *   rejection through the review screen.
 *
 * Every decision is logged with the reviewer's ID.
 *
 * Auth (FA-013): the owner-held staff token (STAFF_RELEASE_TOKEN,
 * see lib/staff/auth.ts) authorizes this endpoint. With no token
 * configured it stays 403-locked exactly as the interim control
 * left it; with a token, the caller presents it as the
 * x-staff-token header and the role checks still apply.
 */

import { NextResponse } from "next/server";
import { assignItem, getStaffMember } from "@/lib/staff/store";
import { findStaffMemberById } from "@/lib/staff/accounts";
import {
  holdItem,
  markDocumentRedrafted,
  markLegalReviewRequired,
  recordCorrection,
  rejectItem,
  releaseItem,
  requestConsumerInput,
  resolveNeedsHumanTask,
} from "@/lib/staff/release";
import { rejectDocument, releaseDocument } from "@/lib/staff/review";
import { requireStaff } from "@/lib/staff/guards";
import {
  STAFF_AUTH_UNAVAILABLE_MESSAGE,
  requireAuthenticatedStaffSession,
  requireStaffTokenAuth,
} from "@/lib/staff/auth";
import type { StaffMember } from "@/lib/staff/types";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";

function staffOrError(staffId: string) {
  return requireStaff(getStaffMember(staffId));
}

export const POST = withJsonErrors(async function POST(request: Request) {
  // Staff auth — merged (auth wave FA-013 + Phase 2 item 5): a
  // signed-in staff session OR the owner-held staff token
  // authorizes the call; with neither, 403. The session is tried
  // first — it is the real mechanism. The token is the interim
  // owner-tooling path. When no token is configured, a caller with
  // no session gets the sign-in message; when a token IS configured
  // and the caller presents a wrong one (or none), the token
  // refusal is returned. Auth runs before hydration and before any
  // body validation or decision is recorded.
  let staff: StaffMember | undefined;
  let tokenAuthorized = false;
  try {
    staff = requireAuthenticatedStaffSession(request);
  } catch (sessionError) {
    try {
      requireStaffTokenAuth(request);
      tokenAuthorized = true;
    } catch (tokenError) {
      const tokenMissing =
        (tokenError as Error).message === STAFF_AUTH_UNAVAILABLE_MESSAGE;
      const err = tokenMissing ? (sessionError as Error) : (tokenError as Error);
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
  }
  await ensureHydrated();
  const body = await request.json().catch(() => ({}));
  const { staffId, action, itemKey } = body as {
    staffId?: string;
    action?: string;
    itemKey?: string;
  };
  if (!action || !itemKey) {
    return NextResponse.json({ error: "action and itemKey are required." }, { status: 400 });
  }
  if (tokenAuthorized && !staffId) {
    return NextResponse.json({ error: "staffId, action, and itemKey are required." }, { status: 400 });
  }
  try {
    if (tokenAuthorized) {
      // Token path: the actor is named by the body staffId, exactly
      // as the interim control did; the token authorizes the caller
      // and the role checks below still apply.
      staff = staffOrError(staffId as string);
    }
    staff = requireStaff(staff);
    switch (action) {
      case "release":
        return NextResponse.json({ decision: releaseItem(itemKey, staff, { documentVersion: body.documentVersion ?? undefined }) });
      case "reject":
        return NextResponse.json({ decision: rejectItem(itemKey, staff, body.reason ?? "", { documentVersion: body.documentVersion ?? undefined }) });
      case "hold":
        return NextResponse.json({ decision: holdItem(itemKey, staff, body.reason) });
      case "legal_review": {
        const consumerId = body.consumerId ?? "";
        if (!consumerId) return NextResponse.json({ error: "consumerId is required for legal_review." }, { status: 400 });
        markLegalReviewRequired(itemKey, consumerId, staff, body.reason ?? "");
        return NextResponse.json({ ok: true });
      }
      case "correction": {
        const correction = body.correction as unknown;
        if (!correction || typeof correction !== "object" || Array.isArray(correction)) {
          return NextResponse.json(
            { error: "A correction must be a structured object { findingId, target, field?, value, action? } — a free-text note corrects nothing." },
            { status: 400 },
          );
        }
        const result = recordCorrection(itemKey, staff, correction as Parameters<typeof recordCorrection>[2]);
        return NextResponse.json({ ok: true, correction: result });
      }
      case "request_input": {
        const findingId = itemKey.replace(/^finding:/, "");
        const card = requestConsumerInput(findingId, staff, body.question ?? "", body.disputesIf ?? "no");
        return NextResponse.json({ card });
      }
      case "resolve_task": {
        const taskId = itemKey.replace(/^task:/, "");
        return NextResponse.json(resolveNeedsHumanTask(taskId, staff));
      }
      case "assign": {
        const assignee = findStaffMemberById(body.assigneeId ?? "");
        if (!assignee) return NextResponse.json({ error: "assigneeId must name a staff member." }, { status: 400 });
        assignItem(itemKey, assignee.id, staff.id);
        return NextResponse.json({ ok: true, assignedTo: assignee.id });
      }
      case "release_document": {
        const documentId = itemKey.replace(/^document:/, "");
        return NextResponse.json({ decision: releaseDocument(documentId, staff) });
      }
      case "reject_document": {
        const documentId = itemKey.replace(/^document:/, "");
        return NextResponse.json({ decision: rejectDocument(documentId, staff, body.reason ?? "") });
      }
      case "redrafted": {
        const documentId = itemKey.replace(/^document:/, "");
        markDocumentRedrafted(documentId, staff);
        return NextResponse.json({ ok: true });
      }
      default:
        return NextResponse.json({ error: `Unknown action "${action}".` }, { status: 400 });
    }
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 403 });
  }
});
