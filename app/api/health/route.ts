import { NextResponse } from "next/server";
import { withJsonErrors } from "@/lib/http/json-handler";

export const GET = withJsonErrors(function GET() {
  return NextResponse.json({
    ok: true,
    service: "clarity-credit-pros",
    session: "0-foundation",
    integrations: "awaiting-integration",
  });
});
