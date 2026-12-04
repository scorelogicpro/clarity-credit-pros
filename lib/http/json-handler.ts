/**
 * Shared JSON-only route-handler guard (master audit P0-5, G-E5).
 *
 * The live bug (2026-11-20): an uncaught throw inside a route
 * handler reached the consumer as Next.js's HTML 500 page, and the
 * client's unconditional res.json() surfaced it as a raw
 * `Unexpected token '<'` parser error. The onboarding step route
 * was wrapped first (app/api/onboarding/step/route.ts); this helper
 * is the same guard for every other route handler, so no API in the
 * app can ever answer HTML on a throw again. A wrapped handler
 * answers JSON 500 with the same plain-words message the step route
 * uses.
 *
 * Usage:
 *   export const POST = withJsonErrors(async function POST(request: NextRequest) { ... });
 * Sync handlers work too — the wrapper is async and awaits the result.
 */
import { NextResponse } from "next/server";

type AnyRouteHandler<Args extends unknown[]> = (...args: Args) => Response | Promise<Response>;

export function withJsonErrors<Args extends unknown[]>(
  handler: AnyRouteHandler<Args>,
): (...args: Args) => Promise<Response> {
  return async (...args: Args) => {
    try {
      return await handler(...args);
    } catch (err) {
      console.error("[api] uncaught route error", err instanceof Error ? err.message : err);
      return NextResponse.json(
        { error: "Something went wrong on our side. Try again." },
        { status: 500 },
      );
    }
  };
}
