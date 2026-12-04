/**
 * POST /api/letterstream/self-test — owner-only LetterStream check
 * (2026-11-22). Off unless LETTERSTREAM_TEST_TOKEN is set (24+ chars)
 * and sent as the X-LetterStream-Test-Token header; otherwise 404.
 *
 * 1. Account status (read-only login + balance check).
 * 2. A 1-page test letter submitted with preauth=1 — LetterStream
 *    validates and prices it but never releases it to print.
 * 3. That held job is cancelled immediately.
 * Nothing is mailed and nothing is charged.
 */
import { timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";
import { withJsonErrors } from "@/lib/http/json-handler";
import { renderLetterPdf } from "@/lib/documents/letter-pdf";
import {
  accountStatus,
  cancelJobs,
  letterStreamUrl,
  nextUniqueId,
  recipientLine,
  senderLine,
  splitUsAddress,
  submitCertifiedLetter,
} from "@/lib/documents/letterstream";

function tokenOk(provided: string | null): boolean {
  const expected = process.env.LETTERSTREAM_TEST_TOKEN ?? "";
  if (expected.length < 24 || !provided) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(provided);
  return a.length === b.length && timingSafeEqual(a, b);
}

export const POST = withJsonErrors(async function POST(request: Request) {
  if (!tokenOk(request.headers.get("x-letterstream-test-token"))) {
    return NextResponse.json({ error: "Not found." }, { status: 404 });
  }
  const account = await accountStatus().catch((e) => ({ ok: false, authenticated: false, raw: String(e) }));
  // LetterStream's own office: the test job is held (preauth) and cancelled, never printed.
  const office = splitUsAddress("8551 East Anderson, Suite 108, Scottsdale, AZ 85255")!;
  const unique = nextUniqueId();
  const docId = unique.slice(-16);
  const job = `CE-SELFTEST-${unique}`;
  const pdf = await renderLetterPdf({
    title: "LetterStream API test",
    body: "LETTERSTREAM API TEST — PREAUTH ONLY\n\nThis job was submitted in preauth mode to verify the Clarity Credit Pros integration and is cancelled immediately. Do not print or mail.",
    signature: null,
    enclosures: [],
    missingEnclosures: [],
  });
  const submit = await submitCertifiedLetter({
    pdf,
    pages: 1,
    job,
    docId,
    to: recipientLine(docId, "LetterStream API Test", "Do Not Mail", office),
    from: senderLine("Clarity Credit Pros", "API Test", office),
    preauth: true,
  });
  const cancel = submit.ok && submit.job ? await cancelJobs([submit.job]).catch((e) => ({ raw: String(e) })) : { raw: "no job to cancel" };
  return NextResponse.json({ endpoint: letterStreamUrl(), account, submit, cancel });
});
