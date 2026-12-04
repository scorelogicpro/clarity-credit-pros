"use client";

import { Suspense, useEffect } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { identifyFromEmailLink, initAnalytics, trackPageview } from "@/lib/analytics/posthog";

function Tracker() {
  const pathname = usePathname();
  const search = useSearchParams();
  useEffect(() => {
    initAnalytics();
    identifyFromEmailLink(window.location.search);
  }, []);
  useEffect(() => {
    if (pathname) trackPageview(pathname);
  }, [pathname, search]);
  return null;
}

export default function Analytics() {
  return (
    <Suspense fallback={null}>
      <Tracker />
    </Suspense>
  );
}
