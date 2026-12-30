"use client";

import Form from "next/form";
import { useEffect, useRef, type ReactNode } from "react";

/**
 * A filter or sort form that applies as soon as a dropdown changes (or any input when debounceInputs is true),
 * so there is no visible Apply button. Keeps a fallback submit control for non-JS/keyboard accessibility.
 */
export function AutoForm({
  children,
  className,
  label,
  debounceInputs = false,
}: {
  children: ReactNode;
  className?: string;
  label?: string;
  debounceInputs?: boolean;
}) {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  return (
    <Form
      action=""
      scroll={false}
      prefetch={false}
      className={className}
      aria-label={label}
      onChange={(e) => {
        const target = e.target;
        if (target instanceof HTMLSelectElement) {
          clearTimeout(timer.current);
          e.currentTarget.requestSubmit();
          return;
        }
        if (!debounceInputs || !(target instanceof HTMLInputElement)) return;
        clearTimeout(timer.current);
        const form = e.currentTarget;
        if (target.type === "text" || target.type === "search") {
          timer.current = setTimeout(() => form.requestSubmit(), 400);
        } else if (target.type !== "hidden") {
          form.requestSubmit();
        }
      }}
    >
      {children}
      <noscript>
        <button type="submit">Apply</button>
      </noscript>
    </Form>
  );
}
