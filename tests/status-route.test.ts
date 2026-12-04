/**
 * Status route must be dynamic — regression test.
 *
 * /api/status reports live process state (Anthropic call attempts and
 * failures, persistence mode). A GET handler with no request argument
 * is statically prerendered by Next.js at build time, freezing the
 * response at build-time values (callsAttempted 0, failures 0) while
 * the live process records real calls. That hid every model-call
 * failure: the step route recorded them, /api/status served a stale
 * snapshot. `force-dynamic` makes the handler run on every request.
 */
import { describe, it, expect } from "vitest";

describe("api/status route", () => {
  it("is force-dynamic so diagnostics reflect the live process", async () => {
    const route = await import("@/app/api/status/route");
    expect((route as { dynamic?: string }).dynamic).toBe("force-dynamic");
  });

  it("a signed-out request gets only LetterStream availability", async () => {
    const prevToken = process.env.STAFF_RELEASE_TOKEN;
    delete process.env.STAFF_RELEASE_TOKEN;
    const route = await import("@/app/api/status/route");
    const res = await route.GET(new Request("http://localhost/api/status"));
    if (prevToken !== undefined) process.env.STAFF_RELEASE_TOKEN = prevToken;
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(Object.keys(body)).toEqual(["integrations"]);
    const integrations = body.integrations as { name: string; state: string; note?: string }[];
    expect(integrations.length).toBeLessThanOrEqual(1);
    for (const i of integrations) {
      expect(i.name.startsWith("LetterStream")).toBe(true);
      expect(i.note).toBeUndefined();
    }
    expect(JSON.stringify(body)).not.toMatch(/staff_session|SUPABASE|ANTHROPIC|webhook|CR-01/i);
  });
});
