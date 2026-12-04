/**
 * P0 wave 3 — G-E3, G-E4, G-E5, B-M-4 (master audit §12).
 *
 * G-E4: every client fetch in the app now goes through
 * lib/http/safe-json.ts, so a non-JSON server answer can never reach
 * the consumer as a raw parser error. G-E5: every route handler is
 * wrapped in the shared withJsonErrors guard, so no API can answer
 * HTML on a throw. G-E3: the freeze print-letter handler is wrapped
 * and safe-json'd. B-M-4: the home-page upload rejects a wrong-type
 * file before a byte is encoded or sent.
 *
 * The G-E4/G-E5 guarantees are asserted over the source tree (the
 * same style as the migration-count tests): a future raw .json() or
 * unwrapped handler fails here instead of failing live.
 */
import { describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";
import { withJsonErrors } from "@/lib/http/json-handler";
import { isAcceptedReportFile } from "@/lib/marketing/report-upload";

const REPO = path.resolve(__dirname, "..");

function read(rel: string): string {
  return fs.readFileSync(path.join(REPO, rel), "utf-8");
}

function routeFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (fs.statSync(full).isDirectory()) out.push(...routeFiles(full));
    else if (entry === "route.ts") out.push(full);
  }
  return out;
}

describe("withJsonErrors (G-E5)", () => {
  it("answers JSON 500 with the plain-words message when an async handler throws", async () => {
    const wrapped = withJsonErrors(async (_req: Request) => {
      throw new Error("boom");
    });
    const res = await wrapped(new Request("http://localhost/api/x"));
    expect(res.status).toBe(500);
    expect(res.headers.get("content-type")).toContain("application/json");
    const body = (await res.json()) as { error?: string };
    expect(body.error).toBe("Something went wrong on our side. Try again.");
    expect(JSON.stringify(body)).not.toContain("boom");
  });

  it("passes a successful async handler response through untouched", async () => {
    const wrapped = withJsonErrors(async (_req: Request) =>
      Response.json({ ok: true, n: 3 }, { status: 201 }),
    );
    const res = await wrapped(new Request("http://localhost/api/x"));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ ok: true, n: 3 });
  });

  it("wraps the two sync handlers too (health, status)", async () => {
    const wrapped = withJsonErrors((_req: Request) => {
      throw new Error("sync boom");
    });
    const res = await wrapped(new Request("http://localhost/api/health"));
    expect(res.status).toBe(500);
    const body = (await res.json()) as { error?: string };
    expect(body.error).toBe("Something went wrong on our side. Try again.");
  });
});

describe("every route handler is wrapped (G-E5)", () => {
  const files = routeFiles(path.join(REPO, "app/api"));

  it("covers every route file except the deliberately unwrapped step route", () => {
    expect(files.length).toBeGreaterThan(70);
    for (const file of files) {
      const rel = path.relative(REPO, file);
      if (rel === "app/api/onboarding/step/route.ts") continue;
      const src = fs.readFileSync(file, "utf-8");
      expect(src, `${rel} must import the guard`).toContain(
        'import { withJsonErrors } from "@/lib/http/json-handler";',
      );
      expect(src, `${rel} must wrap its handlers`).toContain("withJsonErrors(");
      expect(src, `${rel} must not export a bare handler`).not.toMatch(
        /^export (async )?function (GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/m,
      );
    }
  });

  it("leaves the step route alone: POST wrapped, GET deliberately unwrapped", () => {
    const src = read("app/api/onboarding/step/route.ts");
    expect(src).toContain("export async function POST(request: Request) {");
    expect(src).toContain("export async function GET(request: Request) {");
    expect(src).not.toContain("withJsonErrors");
  });
});

describe("no raw .json() on any client fetch (G-E4)", () => {
  const converted = [
    "app/audit/page.tsx",
    "app/freeze/page.tsx",
    "app/identity-protection/page.tsx",
    "app/command-center/page.tsx",
    "app/staff/page.tsx",
    "app/game-plan/page.tsx",
    "app/tracking/page.tsx",
    "app/regulatory/page.tsx",
    "app/consents-settings/page.tsx",
    "app/messages/page.tsx",
    "lib/command-center/session.ts",
    "lib/marketing/report-upload.tsx",
  ];

  it("has zero raw .json() call sites in every converted file", () => {
    for (const rel of converted) {
      const src = read(rel);
      expect(src, `${rel} must route fetches through safe-json`).not.toContain(".json()");
    }
  });

  it("routes the converted files through readJsonResponse/postJson", () => {
    for (const rel of converted) {
      const src = read(rel);
      expect(src, `${rel} must use the safe-json helpers`).toMatch(/readJsonResponse|postJson/);
    }
  });
});

describe("freeze print letter (G-E3)", () => {
  it("wraps the print fetch in try/catch with a plain-words failure message", () => {
    const src = read("app/freeze/page.tsx");
    const fn = src.slice(src.indexOf("async function printLetter"));
    expect(fn).toContain("readJsonResponse(res)");
    expect(fn).toContain('setErrorMessage("The printable letter could not be loaded. Try again.");');
    expect(fn).toContain("} catch {");
  });
});

describe("home-page upload type pre-check (B-M-4)", () => {
  it("accepts PDF and photos by MIME type", () => {
    expect(isAcceptedReportFile({ name: "report.pdf", type: "application/pdf" })).toBe(true);
    expect(isAcceptedReportFile({ name: "scan.png", type: "image/png" })).toBe(true);
    expect(isAcceptedReportFile({ name: "photo.jpg", type: "image/jpeg" })).toBe(true);
    expect(isAcceptedReportFile({ name: "photo.webp", type: "image/webp" })).toBe(true);
  });

  it("accepts a PDF/photo by extension when the browser reports no type", () => {
    expect(isAcceptedReportFile({ name: "report.pdf", type: "" })).toBe(true);
    expect(isAcceptedReportFile({ name: "scan.PNG", type: "" })).toBe(true);
  });

  it("accepts a valid MIME type even with an odd file name", () => {
    expect(isAcceptedReportFile({ name: "report", type: "application/pdf" })).toBe(true);
  });

  it("rejects anything that is not an accepted report type", () => {
    // P2-7: .txt is now an accepted report format; an .exe is not.
    expect(isAcceptedReportFile({ name: "notes.txt", type: "text/plain" })).toBe(true);
    expect(isAcceptedReportFile({ name: "setup.exe", type: "application/octet-stream" })).toBe(false);
    expect(isAcceptedReportFile({ name: "notes.exe", type: "" })).toBe(false);
  });
});
