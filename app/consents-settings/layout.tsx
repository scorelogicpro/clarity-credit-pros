import type { Metadata } from "next";
import { appPageMetadata } from "@/lib/marketing/route-metadata";

/** Signed-in app page: own title, kept out of search (SEO audit P1-2). */
export const metadata: Metadata = appPageMetadata("Consents & Settings");

export default function Layout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
