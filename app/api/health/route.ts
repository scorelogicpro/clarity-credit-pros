import { NextResponse } from "next/server";
import { withJsonErrors } from "@/lib/http/json-handler";

export const GET = withJsonErrors(function GET() {
  return NextResponse.json({
    ok: true,
    service: "muse-ai-credit-enforcement-os",
    session: "0-foundation",
    integrations: "awaiting-integration",
  });
});
