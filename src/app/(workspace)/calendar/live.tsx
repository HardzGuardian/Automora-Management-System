"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

export function LiveCalendar({ revision }: { revision: string }) {
  const router = useRouter();
  useEffect(() => {
    const controller = new AbortController();
    let busy = false;
    async function check() {
      if (document.hidden || busy) return;
      busy = true;
      try {
        const result = await fetch("/api/calendar/revision", { signal: controller.signal, cache: "no-store" });
        if (result.status === 403 || (result.ok && await result.json() !== revision)) router.refresh();
      } catch {
        // Retry after reconnecting without discarding the report draft.
      } finally {
        busy = false;
      }
    }
    const interval = setInterval(check, 5000);
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      controller.abort();
      clearInterval(interval);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [revision, router]);
  return null;
}
