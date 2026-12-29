"use client";

import { useId, useRef, useState, type ReactNode } from "react";
import { buttonClass } from "./styles";

/**
 * Wraps a sensitive action. The trigger opens a modal <dialog> (focus handled by the browser,
 * Esc closes). The action runs only when the user confirms.
 */
export function ConfirmDialog({
  trigger,
  title,
  description,
  confirmLabel = "Confirm",
  askReason = false,
  danger = true,
  onConfirm,
  triggerClassName,
}: {
  /** Optional extra classes for the trigger button (e.g. a compact size). */
  triggerClassName?: string;
  trigger: ReactNode;
  title: string;
  description: string;
  confirmLabel?: string;
  askReason?: boolean;
  danger?: boolean;
  onConfirm: () => void | Promise<void>;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const reason = useRef<HTMLTextAreaElement>(null);
  const titleId = useId();
  const [busy, setBusy] = useState(false);
  return (
    <>
      <button type="button" className={buttonClass("secondary", triggerClassName)} onClick={() => {
        if (reason.current) reason.current.value = "";
        ref.current?.showModal();
      }}>
        {trigger}
      </button>
      <dialog
        ref={ref}
        aria-labelledby={titleId}
        className="m-auto w-[min(28rem,92vw)] rounded-2xl border border-border bg-surface p-0 text-body shadow-[var(--elev-3)] backdrop:bg-black/40"
      >
        <div className="flex flex-col gap-4 whitespace-normal p-6 text-left font-normal">
          <h2 id={titleId} className="m-0 text-lg font-semibold text-foreground">
            {title}
          </h2>
          <p className="text-sm text-muted">{description}</p>
          {askReason && (
            <label className="flex flex-col gap-1 text-sm font-medium">
              Reason (optional)
              <textarea ref={reason} name="reason" maxLength={300} rows={3}
                className="w-full resize-y rounded-md border border-field bg-surface px-3 py-2 font-normal" />
            </label>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" className={buttonClass("secondary")} onClick={() => ref.current?.close()}>
              Cancel
            </button>
            <button
              type="button"
              disabled={busy}
              className={buttonClass(danger ? "danger" : "primary")}
              onClick={async () => {
                setBusy(true);
                try {
                  await onConfirm();
                } finally {
                  setBusy(false);
                  ref.current?.close();
                }
              }}
            >
              {busy ? "Working…" : confirmLabel}
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
}

/** A <form action={serverAction}> that asks for confirmation before submitting. */
export function ConfirmForm({
  action,
  children,
  label,
  title,
  description,
  confirmLabel,
  askReason = false,
  danger = true,
  triggerClassName,
  formClassName = "inline-flex",
}: {
  triggerClassName?: string;
  /** Layout of the form itself. Use a column when the form wraps a lot of content above its button. */
  formClassName?: string;
  action: (formData: FormData) => void | Promise<void>;
  children?: ReactNode;
  /** Trigger content. May include an sr-only suffix so repeated triggers have distinct names. */
  label: ReactNode;
  title: string;
  description: string;
  confirmLabel?: string;
  askReason?: boolean;
  danger?: boolean;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  return (
    <form ref={formRef} action={action} className={formClassName}>
      {children}
      <ConfirmDialog
        triggerClassName={triggerClassName}
        trigger={label}
        title={title}
        description={description}
        confirmLabel={confirmLabel}
        askReason={askReason}
        danger={danger}
        onConfirm={() => formRef.current?.requestSubmit()}
      />
    </form>
  );
}
