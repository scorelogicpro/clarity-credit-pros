import type { Metadata } from "next";
import { appPageMetadata } from "@/lib/marketing/route-metadata";

export const metadata: Metadata = appPageMetadata("Unsubscribe");

export default function Layout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
