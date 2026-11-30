"use client";

import { useActionState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { Alert } from "@/components/ui/alert";
import { buttonClass } from "@/components/ui/styles";
import type { FinanceActionResult } from "@/modules/finance";

type AnyAction<T> = (prev: FinanceActionResult<T> | null, formData: FormData) => Promise<FinanceActionResult<T>>;

export function FinanceActionForm<T>({
  action,
  submitLabel,
  pendingLabel = "Saving…",
  variant = "primary",
  size = "sm",
  resetOnSuccess = true,
  successMessage = "Saved.",
  className = "flex flex-col gap-3",
  children,
}: {
  action: AnyAction<T>;
  submitLabel: string;
  pendingLabel?: string;
  variant?: "primary" | "secondary" | "danger" | "ghost";
  size?: "sm" | "md";
  resetOnSuccess?: boolean;
  successMessage?: string;
  className?: string;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [state, formAction, isPending] = useActionState<FinanceActionResult<T> | null, FormData>(action, null);

  useEffect(() => {
    if (state?.ok) {
      if (resetOnSuccess) formRef.current?.reset();
      router.refresh();
    }
  }, [state, resetOnSuccess, router]);

  return (
    <form ref={formRef} action={formAction} className={className}>
      {children}
      {state && !state.ok ? <Alert tone="error">{state.error.message}</Alert> : null}
      {state?.ok ? <Alert tone="success">{successMessage}</Alert> : null}
      <div>
        <button
          type="submit"
          disabled={isPending}
          className={buttonClass(variant, size === "sm" ? "h-8 px-3 text-xs" : "")}
        >
          {isPending ? pendingLabel : submitLabel}
        </button>
      </div>
    </form>
  );
}
