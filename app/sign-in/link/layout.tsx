import type { Metadata } from "next";
import { appPageMetadata } from "@/lib/marketing/route-metadata";

export const metadata: Metadata = appPageMetadata("Signing In");

export default function Layout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
