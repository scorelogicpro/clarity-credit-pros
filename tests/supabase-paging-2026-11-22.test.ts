/**
 * Hydration reads every row (2026-11-22): the API caps a request at
 * 1,000 rows, so an unpaged read dropped the newest records after a
 * restart ("No document doc-…", "Session not found").
 */
import { describe, it, expect } from "vitest";
import { __selectPagedForTests, SELECT_PAGE_SIZE } from "@/lib/integrations/supabase-client";

function fakeClient(rows: Record<string, unknown>[], cap = SELECT_PAGE_SIZE) {
  const calls: { from: number; to: number; orders: string[] }[] = [];
  const client = {
    from() {
      let filtered = [...rows];
      const orders: string[] = [];
      const q = {
        select() { return q; },
        eq(col: string, v: unknown) { filtered = filtered.filter((r) => r[col] === v); return q; },
        order(col: string) { orders.push(col); return q; },
        async range(from: number, to: number) {
          calls.push({ from, to, orders: [...orders] });
          const sorted = [...filtered].sort((a, b) => {
            for (const o of orders) {
              const x = String(a[o]); const y = String(b[o]);
              if (x !== y) return x < y ? -1 : 1;
            }
            return 0;
          });
          return { data: sorted.slice(from, Math.min(to + 1, from + cap)), error: null };
        },
      };
      return q;
    },
  };
  return { client, calls };
}

describe("paged Supabase reads", () => {
  it("reads all 2,500 rows across pages, newest included, with an id tiebreak", async () => {
    const rows = Array.from({ length: 2500 }, (_, i) => ({ id: `r${String(i).padStart(5, "0")}`, created_at: `2026-11-${String(10 + Math.floor(i / 500)).padStart(2, "0")}` }));
    const { client, calls } = fakeClient(rows);
    const out = await __selectPagedForTests(client, "document_packages", "created_at", null);
    expect(out).toHaveLength(2500);
    expect(new Set(out.map((r) => r.id)).size).toBe(2500);
    expect(out[out.length - 1].id).toBe("r02499");
    expect(calls).toHaveLength(3);
    // Paged on the immutable key, returned in the requested order.
    expect(calls[0].orders).toEqual(["id"]);
    for (let i = 1; i < out.length; i++) expect(String(out[i - 1].created_at) <= String(out[i].created_at)).toBe(true);
  });

  it("filters with eq across pages too", async () => {
    const rows = Array.from({ length: 1500 }, (_, i) => ({ id: `r${String(i).padStart(5, "0")}`, created_at: "2026-11-22", kind: i % 3 === 0 ? "doc" : "other" }));
    const { client } = fakeClient(rows);
    const out = await __selectPagedForTests(client, "t", "created_at", { column: "kind", value: "doc" });
    expect(out).toHaveLength(500);
  });
});

describe("record_snapshots pages on its primary key", () => {
  it("orders pages by (aggregate, app_id), not the mutable updated_at, and returns updated_at order", async () => {
    const rows = Array.from({ length: 1200 }, (_, i) => ({ aggregate: i % 2 ? "a" : "b", app_id: `x${String(i).padStart(5, "0")}`, updated_at: `2026-11-22T00:${String(59 - (i % 60)).padStart(2, "0")}` }));
    const { client, calls } = fakeClient(rows);
    const out = await __selectPagedForTests(client, "record_snapshots", "updated_at", null);
    expect(out).toHaveLength(1200);
    expect(calls[0].orders).toEqual(["aggregate", "app_id"]);
    for (let i = 1; i < out.length; i++) expect(String(out[i - 1].updated_at) <= String(out[i].updated_at)).toBe(true);
  });
});

describe("statement timeouts", () => {
  it("halves the page size and retries the same page instead of failing the whole load", async () => {
    const rows = Array.from({ length: 300 }, (_, i) => ({ aggregate: "s", app_id: `x${String(i).padStart(4, "0")}`, updated_at: "2026-11-22" }));
    let failures = 0;
    const client = {
      from() {
        const q = {
          select() { return q; },
          eq() { return q; },
          order() { return q; },
          async range(from: number, to: number) {
            if (to - from + 1 > 20) { failures += 1; return { data: null, error: { message: "canceling statement due to statement timeout", code: "57014" } }; }
            return { data: rows.slice(from, to + 1), error: null };
          },
        };
        return q;
      },
    };
    const out = await __selectPagedForTests(client, "record_snapshots", "updated_at", null);
    expect(out).toHaveLength(300);
    expect(failures).toBeGreaterThan(0);
  });
});
