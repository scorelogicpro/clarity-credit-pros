/**
 * Ops-page session resolution + shared audit-fix copy (page audit,
 * cross-cutting theme 3 and the /command-center, /tracking,
 * /regulatory, /consents-settings, /messages findings).
 *
 * Consumer identity: the onboarding session id is carried as
 * `?session=<id>` (same mechanism as /onboarding and /game-plan,
 * which read `new URLSearchParams(window.location.search)` and GET
 * /api/onboarding/session?id= — that route returns the session's
 * consumerId plus the contact's email/phone). Until real sign-in
 * exists, a page with no resolvable session shows a signed-out
 * empty state (G-M2, P1-7) — CONSUMER_SESSION_REQUIRED_MESSAGE,
 * no consumer id, nothing loaded — on /command-center, /tracking,
 * /regulatory, /consents-settings, and /messages. The
 * demo-consumer constants (DEMO_CONSUMER_ID + DEMO_CONSUMER_NOTICE)
 * are a default on no page anymore (consents-settings finished in
 * P1 Wave 2a); they stay exported only because the constants test
 * pins their values. Synthetic-consumer-1's records are never
 * presented as the visitor's own on any page.
 *
 * Digest: a cron entry exists in render.yaml
 * (clarity-credit-pros-notification-flush, every 15 min, added P1 Wave 1) but
 * is NOT applied — Render cron jobs have no free tier, so applying
 * it is a paid-plan decision for the owner. Until it is applied,
 * no schedule runs, so the digest toggle copy (DIGEST_ON_MESSAGE)
 * still says no automatic digest is scheduled yet, and the flush
 * endpoint (app/api/command-center/notifications/flush/route.ts)
 * is only called by hand.
 *
 * Dispute complaints: the regulatory complaints API returns no
 * status or consumer-approval field for dispute documents (only
 * readiness), so the display status is derived from readiness —
 * MAIL-READY is "ready to mail", not "approved": approval to
 * submit is recorded on the Disputes page when the consumer signs
 * and authorizes mailing. A true "approved by you" state needs the
 * API to return signature/mailingAuthorization.
 */

import { identifyConsumer } from "@/lib/analytics/posthog";
import { readJsonResponse } from "@/lib/http/safe-json";

/** Demo-consumer constants (G-M2, P1-7): a default on no page
 *  anymore — all five ops pages show a signed-out empty state.
 *  Kept exported only because the constants test pins their
 *  values. Do not reintroduce them as a default on any page. */
export const DEMO_CONSUMER_ID = "synthetic-consumer-1";

/** Mandatory label when no onboarding session resolves. */
export const DEMO_CONSUMER_NOTICE =
  "Demo consumer — sign-in is not built yet; these are not your records.";

export const DIGEST_ON_MESSAGE =
  "Digest is on — held until a digest is sent (no automatic digest is scheduled yet).";

/** Consents-settings wording (the accurate one): essential reminders
 *  still arrive — lib/command-center/notifications.ts preserves
 *  essential events on unsubscribe. Used on both pages. */
export const UNSUBSCRIBE_MESSAGE =
  "Email unsubscribed for non-essential messages. Deadline reminders still arrive.";
export const UNSUBSCRIBE_FOOTNOTE =
  "Unsubscribing email stops non-essential messages only. Deadline and response-window reminders, and the mailing and delivery notices that start the response clock, still arrive.";

export const LOAD_ERROR_MESSAGE = "Couldn't load your records — try Refresh";

export const NO_PHONE_MESSAGE = "No phone number on file — texts can't be sent yet.";

export interface SessionConsumer {
  consumerId: string;
  phone: string | null;
  email: string | null;
}

/**
 * Tab-scoped persistence for the onboarding session id — the same
 * mechanism the Freeze Center already uses for its background-minted
 * session (`freeze-session-id` in sessionStorage, app/freeze/
 * page.tsx). The wizard holds the session id in React state only,
 * and every consumer page resolved it from `?session=` alone, so
 * any navigation through the header nav (whose links carry no
 * session) or any reload dropped the session and every downstream
 * page — game plan, audit, documents, Command Center — showed an
 * empty "open it from your onboarding session" state even in the
 * same tab immediately after the wizard completed. The id is
 * session-based identity (no login exists), so it lives in
 * sessionStorage: it survives navigation and reload in the tab,
 * and it dies with the tab. The `?session=` URL param still wins
 * when present (a shared link, a marketing redirect); the stored
 * id is the fallback, never the authority over an explicit param.
 * All access is guarded: sessionStorage throws in some privacy
 * modes and does not exist server-side, so every call degrades to
 * "no stored id" instead of throwing. `storage` is injectable so
 * tests can pass a Map-backed fake (node has no sessionStorage).
 */
export const ONBOARDING_SESSION_STORAGE_KEY = "onboarding-session-id";

type SessionIdStorage = Pick<Storage, "getItem" | "setItem"> | null;

function defaultSessionStorage(): SessionIdStorage {
  try {
    if (typeof window === "undefined" || !window.sessionStorage) return null;
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export function storeOnboardingSessionId(id: string, storage: SessionIdStorage = defaultSessionStorage()): void {
  if (!id || !storage) return;
  try {
    storage.setItem(ONBOARDING_SESSION_STORAGE_KEY, id);
  } catch {
    // Persistence is best-effort — the ?session= param still works.
  }
}

export function readStoredOnboardingSessionId(
  storage: SessionIdStorage = defaultSessionStorage(),
): string | null {
  if (!storage) return null;
  try {
    const id = storage.getItem(ONBOARDING_SESSION_STORAGE_KEY);
    if (id && id.length > 0) return id;
  } catch {
    // fall through to the signed-in id
  }
  // A customer who signed in with a password is remembered on this
  // browser (every tab), not only in the tab that signed in.
  if (storage !== defaultSessionStorage()) return null;
  const remembered = readSignedInSessionId();
  if (remembered) storeOnboardingSessionId(remembered, storage);
  return remembered;
}

/** Signed-in customers (2026-11-22): the session id is kept in
 *  localStorage so a new tab or a reopened browser stays signed in. */
export const SIGNED_IN_SESSION_STORAGE_KEY = "ce-signed-in-session-id";

function defaultLocalStorage(): SessionIdStorage {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

export function storeSignedInSessionId(id: string): void {
  storeOnboardingSessionId(id);
  const local = defaultLocalStorage();
  if (!id || !local) return;
  try {
    local.setItem(SIGNED_IN_SESSION_STORAGE_KEY, id);
  } catch {
    // best-effort
  }
}

export function readSignedInSessionId(): string | null {
  const local = defaultLocalStorage();
  if (!local) return null;
  try {
    const id = local.getItem(SIGNED_IN_SESSION_STORAGE_KEY);
    return id && id.length > 0 ? id : null;
  } catch {
    return null;
  }
}

/** Sign-out: forget the session id in this tab and on this browser. */
export function clearStoredSessionIds(): void {
  for (const store of [defaultSessionStorage(), defaultLocalStorage()]) {
    try {
      (store as Storage | null)?.removeItem(ONBOARDING_SESSION_STORAGE_KEY);
      (store as Storage | null)?.removeItem(SIGNED_IN_SESSION_STORAGE_KEY);
    } catch {
      // best-effort
    }
  }
}

/** The session id for a page: the `?session=` URL param when
 *  present, otherwise the id stored in sessionStorage by the
 *  wizard (or by any page that resolved one). Returns null when
 *  neither exists — the caller shows its signed-out empty state. */
export function resolveOnboardingSessionId(
  search: string,
  storage: SessionIdStorage = defaultSessionStorage(),
): string | null {
  return new URLSearchParams(search).get("session") ?? readStoredOnboardingSessionId(storage);
}

/**
 * Resolve the consumer from an onboarding `?session=` id. `search`
 * is the page's query string (e.g. window.location.search); `fetchFn`
 * defaults to global fetch and is injectable for tests. The id
 * itself resolves through resolveOnboardingSessionId, so a stored
 * tab session counts when the URL carries none. Returns null
 * when there is no session id, the session fetch fails, or the
 * session carries no consumerId — the caller then shows the
 * signed-out empty state (CONSUMER_SESSION_REQUIRED_MESSAGE) and
 * loads nothing.
 */
export async function resolveSessionConsumer(
  search: string,
  fetchFn: typeof fetch = fetch,
  storage: SessionIdStorage = defaultSessionStorage(),
): Promise<SessionConsumer | null> {
  const sessionId = resolveOnboardingSessionId(search, storage);
  if (!sessionId) return null;
  let res: Response;
  try {
    res = await fetchFn(`/api/onboarding/session?id=${encodeURIComponent(sessionId)}`);
  } catch {
    return null;
  }
  if (!res.ok) return null;
  const data = (await readJsonResponse(res)) as {
    consumerId?: unknown;
    contact?: { phone?: unknown; email?: unknown } | null;
  } | null;
  if (!data || typeof data.consumerId !== "string" || data.consumerId.length === 0) return null;
  if (typeof window !== "undefined") void identifyConsumer(data.consumerId).catch(() => undefined);
  return {
    consumerId: data.consumerId,
    phone: typeof data.contact?.phone === "string" ? data.contact.phone : null,
    email: typeof data.contact?.email === "string" ? data.contact.email : null,
  };
}

/** Plain-words refusal when a consumer record is asked for without
 *  an onboarding session that owns it (D-S1, P0-1): the request
 *  carries no session id, an unknown session id, or a session for a
 *  different consumer. Returned with 403 by /api/messages and
 *  /api/command-center/preferences; the pages surface it instead of
 *  a silent empty state. */
export const CONSUMER_SESSION_REQUIRED_MESSAGE =
  "Your messages and notification settings are private to your onboarding session — this request did not include a session that owns these records, so nothing was shown or changed. Open the page from your onboarding link to see your own records.";

/** The stored channel "unknown" is jargon — show "not set yet". */
export function channelLabel(channel: string): string {
  return channel === "unknown" ? "not set yet" : channel;
}

/**
 * Dispute-complaint display state, derived from the document
 * readiness the regulatory API returns (see header note: no
 * status/approval field exists on that record).
 */
export function disputeComplaintDisplay(readiness: string): { status: string; approval: string } {
  if (readiness === "MAIL-READY") {
    return {
      status: "ready to mail",
      approval:
        "approval to submit is recorded on the Disputes page when you sign and authorize mailing",
    };
  }
  if (readiness === "GATE-BLOCKED") {
    return { status: "blocked — quality gate failed", approval: "awaiting your approval" };
  }
  return { status: "draft", approval: "awaiting your approval" };
}
