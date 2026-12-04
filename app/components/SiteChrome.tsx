"use client";

/**
 * Site chrome for every page except the home page (which renders its
 * own) and the staff console: the home page's glass nav at the top and
 * its footer at the bottom, so every page matches the home page.
 */
import { usePathname } from "next/navigation";
import SiteNav from "@/lib/landing/SiteNav";
import SiteFooter from "@/lib/landing/SiteFooter";

function showsSiteChrome(pathname: string): boolean {
  return pathname !== "/" && pathname !== "/staff" && !pathname.startsWith("/staff/");
}

export function SiteChromeTop() {
  const pathname = usePathname() ?? "/";
  return showsSiteChrome(pathname) ? <SiteNav /> : null;
}

export function SiteChromeBottom() {
  const pathname = usePathname() ?? "/";
  return showsSiteChrome(pathname) ? <SiteFooter /> : null;
}
