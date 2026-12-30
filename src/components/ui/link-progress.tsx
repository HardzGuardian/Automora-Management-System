"use client";

import { useLinkStatus } from "next/link";

/** Keep the current view in place until the destination can render in one frame. */
export function LinkProgress() {
  const { pending } = useLinkStatus();
  if (!pending) return null;
  return (
    <span data-pending="" role="status" className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 overflow-hidden rounded-full">
      <span className="sr-only">Loading</span>
      <span className="link-progress block h-full origin-left bg-current" />
    </span>
  );
}
