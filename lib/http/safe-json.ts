/**
 * Safe JSON responses for client fetches — live bug 2026-11-20.
 *
 * A server that answers with an HTML error page (a 500, or a proxy
 * page during a deploy) used to reach the consumer as a raw parser
 * error: `Unexpected token '<', "<!DOCTYPE "... is not valid JSON`,
 * because callers did `await res.json()` unconditionally. These
 * helpers check the answer is JSON before parsing, and never throw
 * a parser message: a non-JSON answer becomes one plain-words
 * error the wizard can show ("The server didn't answer properly.
 * Try again."). Server JSON error bodies keep their own message,
 * which routes already write in plain words.
 */

/** Plain-words error for any answer that is not JSON. */
export const NON_JSON_ERROR_MESSAGE = "The server didn't answer properly. Try again.";

/**
 * Read a fetch Response as a JSON object. Returns null when the
 * answer is not JSON (HTML error page, empty body, JSON array or
 * scalar) instead of throwing. Never throws.
 */
export async function readJsonResponse(res: Response): Promise<Record<string, any> | null> {
  const contentType = res.headers.get("content-type") ?? "";
  if (contentType && !contentType.includes("json")) return null;
  let text: string;
  try {
    text = await res.text();
  } catch {
    return null;
  }
  if (!text.trim()) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, any>;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * POST JSON and return the parsed JSON object. Throws a plain-words
 * error when the server does not answer with JSON, and the server's
 * own `error` message (already plain words) for a JSON error answer.
 * Never throws a parser message.
 */
export async function postJson(url: string, body: unknown): Promise<any> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await readJsonResponse(res);
  if (data === null) throw new Error(NON_JSON_ERROR_MESSAGE);
  if (!res.ok) {
    throw new Error(
      typeof data.error === "string" && data.error ? data.error : NON_JSON_ERROR_MESSAGE,
    );
  }
  return data;
}
