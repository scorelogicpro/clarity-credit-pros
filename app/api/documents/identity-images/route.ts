/**
 * Identity image upload — Master Prompt Part III §11.1 (S3-04b).
 *
 * POST { sessionId, kind: "photo-id" | "proof-of-address",
 *        fileName, fileType, fileData } → { s3Key, stored: "s3",
 *        fileName }.
 *
 * The consumer's actual photo ID / proof-of-address image, stored
 * in the private storage bucket under `identity/` (Supabase Storage
 * by default, S3 when STORAGE_PROVIDER=s3). The key is returned
 * ONLY on a provider 200. When storage is unconfigured (or the file is not
 * an image, or the PUT fails) the route answers 503 with the
 * reason — the enclosure is never recorded as supplied without
 * the image, and readiness never flips to MAIL-READY on
 * attestation alone. Base64 file bytes follow the report-upload
 * route's pattern (fileData).
 *
 * The stored image is recorded on the session
 * (session.identityImages) on a successful POST, so the wizard's
 * documents step and the Documents page share the same record:
 * a license uploaded in one place shows as attached in the other.
 *
 * GET ?sessionId= → { photoId, proofOfAddress } (each
 * { s3Key, fileName } or null) — the shared read both pages use
 * on load.
 *
 * DELETE { sessionId, kind } → { ok: true } — clears the session
 * record for that kind, so it no longer attaches to any letter.
 * The storage object itself is not deleted: neither storage client
 * has a delete operation, and an unreferenced private object is never
 * read or attached again. The UI says "removed from your file",
 * never "deleted".
 */

import { NextResponse } from "next/server";
import { storeIdentityImageBytes } from "@/lib/integrations/file-store";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { getSession, saveSession, type StoredIdentityImage } from "@/lib/onboarding/store";
import { withJsonErrors } from "@/lib/http/json-handler";

type IdentityKind = "photo-id" | "proof-of-address";

function kindField(kind: IdentityKind): "photoId" | "proofOfAddress" {
  return kind === "photo-id" ? "photoId" : "proofOfAddress";
}

function imagesFor(session: NonNullable<ReturnType<typeof getSession>>): {
  photoId: StoredIdentityImage | null;
  proofOfAddress: StoredIdentityImage | null;
} {
  const images = session.identityImages ?? { photoId: null, proofOfAddress: null };
  return {
    photoId: images.photoId ?? null,
    proofOfAddress: images.proofOfAddress ?? null,
  };
}

export const GET = withJsonErrors(async function GET(request: Request) {
  await ensureHydrated();
  const sessionId = new URL(request.url).searchParams.get("sessionId");
  if (!sessionId) return NextResponse.json({ error: "sessionId is required." }, { status: 400 });
  const session = getSession(sessionId);
  if (!session) return NextResponse.json({ error: "Session not found." }, { status: 404 });
  return NextResponse.json(imagesFor(session));
});

export const POST = withJsonErrors(async function POST(request: Request) {
  await ensureHydrated();
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be JSON." }, { status: 400 });
  }
  const { sessionId, kind, fileName, fileType, fileData } = (body ?? {}) as {
    sessionId?: unknown;
    kind?: unknown;
    fileName?: unknown;
    fileType?: unknown;
    fileData?: unknown;
  };
  if (typeof sessionId !== "string" || sessionId.length === 0) {
    return NextResponse.json({ error: "sessionId is required." }, { status: 400 });
  }
  const session = getSession(sessionId);
  if (!session) return NextResponse.json({ error: "Session not found." }, { status: 404 });
  if (kind !== "photo-id" && kind !== "proof-of-address") {
    return NextResponse.json({ error: 'kind must be "photo-id" or "proof-of-address".' }, { status: 400 });
  }
  if (typeof fileName !== "string" || fileName.trim().length === 0) {
    return NextResponse.json({ error: "fileName is required." }, { status: 400 });
  }
  if (typeof fileType !== "string" || fileType.trim().length === 0) {
    return NextResponse.json({ error: "fileType is required." }, { status: 400 });
  }
  if (typeof fileData !== "string" || fileData.length === 0) {
    return NextResponse.json({ error: "fileData (base64 file bytes) is required." }, { status: 400 });
  }
  let bytes: Buffer;
  try {
    bytes = Buffer.from(fileData, "base64");
  } catch {
    return NextResponse.json({ error: "fileData is not valid base64." }, { status: 400 });
  }
  const result = await storeIdentityImageBytes({
    consumerId: session.consumerId,
    kind,
    fileName: fileName.trim(),
    fileType: fileType.trim(),
    bytes,
  });
  if (result.stored !== "stored" || !result.s3Key) {
    return NextResponse.json(
      { error: result.error ?? "The image could not be stored. Storage is not configured." },
      { status: 503 },
    );
  }
  // Recorded ONLY on a provider 200 — the shared record both pages read.
  const stored: StoredIdentityImage = { s3Key: result.s3Key, fileName: fileName.trim() };
  if (!session.identityImages) {
    session.identityImages = { photoId: null, proofOfAddress: null };
  }
  session.identityImages[kindField(kind)] = stored;
  saveSession(session);
  return NextResponse.json({ s3Key: result.s3Key, stored: "stored", fileName: fileName.trim() });
});

export const DELETE = withJsonErrors(async function DELETE(request: Request) {
  await ensureHydrated();
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be JSON." }, { status: 400 });
  }
  const { sessionId, kind } = (body ?? {}) as { sessionId?: unknown; kind?: unknown };
  if (typeof sessionId !== "string" || sessionId.length === 0) {
    return NextResponse.json({ error: "sessionId is required." }, { status: 400 });
  }
  const session = getSession(sessionId);
  if (!session) return NextResponse.json({ error: "Session not found." }, { status: 404 });
  if (kind !== "photo-id" && kind !== "proof-of-address") {
    return NextResponse.json({ error: 'kind must be "photo-id" or "proof-of-address".' }, { status: 400 });
  }
  if (!session.identityImages) {
    session.identityImages = { photoId: null, proofOfAddress: null };
  }
  session.identityImages[kindField(kind)] = null;
  saveSession(session);
  return NextResponse.json({ ok: true, ...imagesFor(session) });
});
