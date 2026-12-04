/**
 * LetterStream Integration API client (2026-11-22), written to
 * "Mail Fulfillment by LetterStream — Integration API" (Oct 2026):
 *
 * - Endpoint: POST https://www.letterstream.com/apis/index.php
 *   (multipart/form-data). LETTERSTREAM_API_URL may override it.
 * - Auth on every call: a=API_ID, t=unique numeric id (10–18 digits,
 *   accepted once), h=md5(base64(last6(t) + API_KEY + first6(t))).
 * - Single-letter submission ("HTTP POST, method 2", 50/day): job
 *   (unique), to[] = "docid:name1:name2:addr1:addr2:city:state:zip",
 *   from = "name1:name2:addr1:addr2:city:state:zip", single_file (pdf),
 *   pages, mailtype=certified (with Electronic Return Receipt),
 *   coversheet=Y (the letter is not laid out for window envelopes).
 * - Response codes: -100 submitted, -200 preauth accepted (held until
 *   doauth), -911 accepted but held for insufficient prepaid funds.
 * - Tracking is not returned at submission; it is read later with
 *   getinfo=trackx (json) by doc_id, or pushed by LetterStream.
 *
 * Server-side only. The API key never leaves this module.
 */

import { createHash, randomInt } from "crypto";

export const LETTERSTREAM_DEFAULT_URL = "https://www.letterstream.com/apis/index.php";

export type LsFetch = (url: string, init: { method: "POST"; body: FormData; signal: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  text: () => Promise<string>;
}>;

let testFetch: LsFetch | null = null;
/** Tests inject a fake fetch; no test ever calls the live API. */
export function __setLetterStreamClientFetchForTests(fn: LsFetch | null): void {
  testFetch = fn;
}

export function letterStreamUrl(): string {
  return (process.env.LETTERSTREAM_API_URL || LETTERSTREAM_DEFAULT_URL).trim();
}

export function letterStreamCredentials(): { apiId: string; apiKey: string } | null {
  const apiId = process.env.LETTERSTREAM_API_ID?.trim();
  const apiKey = process.env.LETTERSTREAM_API_KEY?.trim();
  return apiId && apiKey ? { apiId, apiKey } : null;
}

let lastUnique = 0;
/** A numeric id never reused by this process: ms timestamp + 2 random
 *  digits (15 digits), strictly increasing. */
export function nextUniqueId(now: number = Date.now()): string {
  let candidate = now * 100 + randomInt(0, 100);
  if (candidate <= lastUnique) candidate = lastUnique + 1;
  lastUnique = candidate;
  return String(candidate);
}

/** h = md5(base64(last 6 of t + api_key + first 6 of t)). */
export function letterStreamHash(uniqueId: string, apiKey: string): string {
  const toHash = `${uniqueId.slice(-6)}${apiKey}${uniqueId.slice(0, 6)}`;
  return createHash("md5").update(Buffer.from(toHash, "utf8").toString("base64")).digest("hex");
}

export function authFields(creds: { apiId: string; apiKey: string }, uniqueId: string = nextUniqueId()): Record<string, string> {
  return { a: creds.apiId, t: uniqueId, h: letterStreamHash(uniqueId, creds.apiKey) };
}

/** Address fields may not contain the ":" or "|" delimiters. */
export function cleanField(value: string | null | undefined): string {
  return (value ?? "").replace(/[:|]/g, " ").replace(/\s+/g, " ").trim();
}

export interface UsAddress {
  addr1: string;
  addr2: string;
  city: string;
  state: string;
  zip: string;
}

/** Split "street[, suite], City, ST 12345[-6789]" into fields; null when it isn't a US address. */
export function splitUsAddress(oneLine: string): UsAddress | null {
  const parts = oneLine.split(",").map((p) => p.trim()).filter(Boolean);
  if (parts.length < 3) return null;
  const last = parts[parts.length - 1];
  const m = /^([A-Za-z]{2})\s+(\d{5}(?:-\d{4})?)$/.exec(last);
  if (!m) return null;
  const city = parts[parts.length - 2];
  const street = parts.slice(0, -2);
  return {
    addr1: street[0],
    addr2: street.slice(1).join(", "),
    city,
    state: m[1].toUpperCase(),
    zip: m[2],
  };
}

export function recipientLine(docId: string, name1: string, name2: string, a: UsAddress): string {
  return [docId, name1, name2, a.addr1, a.addr2, a.city, a.state, a.zip].map(cleanField).join(":");
}

export function senderLine(name1: string, name2: string, a: UsAddress): string {
  return [name1, name2, a.addr1, a.addr2, a.city, a.state, a.zip].map(cleanField).join(":");
}

export interface LsResponse {
  code: string | null;
  details: string;
  job: string | null;
  docId: string | null;
  cost: string | null;
  authcode: string | null;
  raw: string;
}

function tag(xml: string, name: string): string | null {
  const m = new RegExp(`<${name}>\\s*([\\s\\S]*?)\\s*</${name}>`, "i").exec(xml);
  return m ? m[1].trim() : null;
}

/** Read a LetterStream answer: XML (documented) or JSON (responseformat=json). */
export function parseLetterStreamResponse(raw: string): LsResponse {
  const text = raw.trim();
  if (text.startsWith("{") || text.startsWith("[")) {
    try {
      const flat = JSON.stringify(JSON.parse(text));
      const pick = (k: string) => {
        const m = new RegExp(`"${k}"\\s*:\\s*"?(-?[^",}\\]]+)"?`, "i").exec(flat);
        return m ? m[1].trim() : null;
      };
      return { code: pick("code"), details: pick("details") ?? "", job: pick("job"), docId: pick("id"), cost: pick("cost"), authcode: pick("authcode"), raw: text };
    } catch {
      // fall through to XML parsing
    }
  }
  const doc = /<doc>([\s\S]*?)<\/doc>/i.exec(text)?.[1] ?? "";
  return {
    code: tag(text, "code"),
    details: tag(text, "details") ?? text.slice(0, 200),
    job: tag(doc, "job") ?? tag(text, "job"),
    docId: tag(doc, "id"),
    cost: tag(text, "cost"),
    authcode: tag(text, "authcode"),
    raw: text,
  };
}

async function post(fields: Record<string, string>, file?: { field: string; name: string; bytes: Uint8Array }): Promise<{ status: number; text: string }> {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  if (file) form.append(file.field, new Blob([Buffer.from(file.bytes)], { type: "application/pdf" }), file.name);
  const fetchFn: LsFetch =
    testFetch ?? ((url, init) => fetch(url, init) as unknown as ReturnType<LsFetch>);
  const res = await fetchFn(letterStreamUrl(), { method: "POST", body: form, signal: AbortSignal.timeout(30000) });
  return { status: res.status, text: await res.text() };
}

export type SubmitOutcome =
  | { ok: true; state: "submitted" | "preauth" | "held_funds"; job: string | null; docId: string; cost: string | null; authcode: string | null; details: string }
  | { ok: false; code: string; message: string };

/** Submit one letter: USPS Certified Mail with Electronic Return
 *  Receipt ("certified", the default) or First-Class Mail ("firstclass"). */
export async function submitCertifiedLetter(input: {
  pdf: Uint8Array;
  pages: number;
  job: string;
  docId: string;
  to: string;
  from: string;
  preauth?: boolean;
  mailtype?: "certified" | "firstclass";
}): Promise<SubmitOutcome> {
  const creds = letterStreamCredentials();
  if (!creds) return { ok: false, code: "PROVIDER_NOT_CONFIGURED", message: "LetterStream API ID and key are not set." };
  let res: { status: number; text: string };
  try {
    res = await post(
      {
        ...authFields(creds),
        job: input.job,
        "to[]": input.to,
        from: input.from,
        pages: String(input.pages),
        mailtype: input.mailtype ?? "certified",
        coversheet: "Y",
        duplex: "N",
        ink: "B",
        ...(input.preauth ? { preauth: "1" } : {}),
      },
      { field: "single_file", name: `${input.job}.pdf`, bytes: input.pdf },
    );
  } catch (err) {
    return { ok: false, code: "PROVIDER_UNREACHABLE", message: `LetterStream could not be reached: ${err instanceof Error ? err.message : String(err)}.` };
  }
  const parsed = parseLetterStreamResponse(res.text);
  const code = parsed.code?.replace(/\s/g, "") ?? "";
  const base = { job: parsed.job, docId: parsed.docId ?? input.docId, cost: parsed.cost, authcode: parsed.authcode, details: parsed.details };
  if (code === "-100") return { ok: true, state: "submitted", ...base };
  if (code === "-200") return { ok: true, state: "preauth", ...base };
  if (code === "-911") return { ok: true, state: "held_funds", ...base };
  const auth = /^(IDOK|BAD|DUP)\b/.exec(res.text.trim())?.[1];
  if (auth) {
    const why = auth === "BAD" ? "the API ID is not valid" : auth === "IDOK" ? "the API key does not match the API ID" : "a request id was reused";
    return { ok: false, code: `AUTH_${auth}`, message: `LetterStream refused the login — ${why}.` };
  }
  return { ok: false, code: code ? `LS_${code}` : `HTTP_${res.status}`, message: `LetterStream did not accept the letter${code ? ` (code ${code})` : ""}: ${parsed.details.slice(0, 200)}` };
}

/** The 20- or 22-digit USPS tracking number in a trackx answer, if one exists yet. */
export function trackingNumberIn(text: string): string | null {
  const m = /\b(9\d{21}|7\d{19})\b/.exec(text);
  return m ? m[1] : null;
}

/** Tracking for a submitted letter, by LetterStream doc id. */
export async function fetchTracking(docId: string): Promise<{ ok: true; trackingNumber: string | null; delivered: boolean; raw: string } | { ok: false; message: string }> {
  const creds = letterStreamCredentials();
  if (!creds) return { ok: false, message: "LetterStream API ID and key are not set." };
  try {
    const res = await post({ ...authFields(creds), doc_id: docId, getinfo: "trackx", responseformat: "json" });
    return { ok: true, trackingNumber: trackingNumberIn(res.text), delivered: /delivered/i.test(res.text), raw: res.text.slice(0, 2000) };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) };
  }
}

/** Read-only login + balance check. */
export async function accountStatus(): Promise<{ ok: boolean; authenticated: boolean; raw: string }> {
  const creds = letterStreamCredentials();
  if (!creds) return { ok: false, authenticated: false, raw: "LetterStream API ID and key are not set." };
  const res = await post({ ...authFields(creds), accountstatus: "1", debug: "3" });
  const authFailed = /^(IDOK|BAD|DUP)\b/.test(res.text.trim());
  return { ok: res.status === 200 && !authFailed, authenticated: !authFailed && res.status === 200, raw: res.text.slice(0, 1500) };
}

/** Cancel unpaid / preauth jobs. */
export async function cancelJobs(jobIds: string[]): Promise<{ raw: string }> {
  const creds = letterStreamCredentials();
  if (!creds) return { raw: "not configured" };
  const res = await post({ ...authFields(creds), cancel_jobs: jobIds.join(","), debug: "3" });
  return { raw: res.text.slice(0, 1500) };
}
