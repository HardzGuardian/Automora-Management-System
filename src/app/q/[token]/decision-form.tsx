"use client";

import { useActionState, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { formatMoney, toMinor } from "@/lib/money";
import { buttonClass, inputClass } from "@/components/ui/styles";
import type { PublicQuotationView } from "@/modules/quotations";
import { submitPublicDecisionAction, type PublicDecisionState } from "./actions";

const initial: PublicDecisionState = {};

export function PublicDecisionForm({
  token,
  quotation,
}: {
  token: string;
  quotation: PublicQuotationView;
}) {
  const [state, action, pending] = useActionState(submitPublicDecisionAction, initial);
  const defaultOpt =
    quotation.options.find((o) => o.isRecommended)?.id ??
    quotation.options[0]?.id ??
    "";
  const [selectedOptionId, setSelectedOptionId] = useState(defaultOpt);
  const [mode, setMode] = useState<"accept" | "reject">("accept");

  const money = (v: string) => {
    const neg = v.startsWith("-");
    return `${neg ? "-" : ""}${formatMoney(toMinor(neg ? v.slice(1) : v), quotation.currency)}`;
  };

  const chosen = quotation.options.find((o) => o.id === selectedOptionId);

  return (
    <form action={action} className="flex flex-col gap-5 rounded-2xl border border-border bg-surface p-5 shadow-[var(--elev-1)] sm:p-6">
      <input type="hidden" name="token" value={token} />
      <input type="hidden" name="decision" value={mode === "accept" ? "accepted" : "rejected"} />
      <input type="hidden" name="selectedOptionId" value={selectedOptionId} />

      <div>
        <h2 className="m-0 text-lg font-semibold text-foreground">Select a pricing option &amp; respond</h2>
        <p className="mt-1 text-sm text-muted">
          Compare the packages above, select one option, and confirm your acceptance or decline with an optional comment.
        </p>
      </div>

      {state.error ? <Alert tone="error">{state.error}</Alert> : null}

      <fieldset className="flex flex-col gap-2.5 border-0 p-0 m-0">
        <legend className="mb-2 text-sm font-medium text-foreground">Pricing option</legend>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {quotation.options.map((opt) => {
            const active = selectedOptionId === opt.id;
            return (
              <label
                key={opt.id}
                className={`flex cursor-pointer flex-col justify-between gap-2 rounded-xl border p-4 transition-colors ${
                  active ? "border-primary bg-primary-soft/40 ring-1 ring-primary" : "border-border bg-background hover:border-primary/40"
                }`}
              >
                <span className="flex items-start justify-between gap-2">
                  <span className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="optionChoice"
                      value={opt.id}
                      checked={active}
                      onChange={() => setSelectedOptionId(opt.id)}
                      className="size-4 accent-primary"
                    />
                    <span className="font-semibold text-foreground">{opt.title}</span>
                  </span>
                  {opt.isRecommended ? (
                    <span className="rounded-full bg-primary px-2 py-0.5 text-[11px] font-medium text-white">Recommended</span>
                  ) : null}
                </span>
                <span className="text-xl font-bold tabular-nums text-primary-ink">{money(opt.grandTotal)}</span>
                {opt.deliveryTimeline ? <span className="text-xs text-muted">Timeline: {opt.deliveryTimeline}</span> : null}
              </label>
            );
          })}
        </div>
      </fieldset>

      <div className="flex flex-wrap gap-2 border-t border-border pt-4">
        <button
          type="button"
          onClick={() => setMode("accept")}
          className={buttonClass(mode === "accept" ? "primary" : "secondary", "min-h-9")}
        >
          Accept quotation
        </button>
        <button
          type="button"
          onClick={() => setMode("reject")}
          className={buttonClass(mode === "reject" ? "danger" : "secondary", "min-h-9")}
        >
          Decline quotation
        </button>
      </div>

      {mode === "accept" ? (
        <div className="flex flex-col gap-3 rounded-xl border border-primary/25 bg-primary-soft/20 p-4">
          <div className="text-sm text-foreground">
            Selected package: <strong>{chosen?.title ?? "—"}</strong> · Total payable:{" "}
            <strong className="tabular-nums">{chosen ? money(chosen.grandTotal) : "—"}</strong>
          </div>
          <label className="flex items-start gap-2.5 text-sm text-foreground">
            <input type="checkbox" name="confirmAccept" required className="mt-0.5 size-4 accent-primary" />
            <span>
              I confirm acceptance of <strong>{chosen?.title}</strong> and agree to the scope, validity, and payment terms in this quotation.
            </span>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium text-foreground">Notes for Automora (optional)</span>
            <textarea name="comment" rows={2} maxLength={2000} className={inputClass} placeholder="Any kickoff notes or PO reference..." />
          </label>
          <div>
            <button type="submit" disabled={pending} className={buttonClass("primary")}>
              {pending ? "Recording acceptance…" : "Confirm & Accept Quotation"}
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-3 rounded-xl border border-danger/25 bg-danger-soft/20 p-4">
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium text-foreground">Reason for declining (optional)</span>
            <textarea name="comment" rows={3} maxLength={2000} className={inputClass} placeholder="Share feedback or changes needed..." />
          </label>
          <div>
            <button type="submit" disabled={pending} className={buttonClass("danger")}>
              {pending ? "Submitting…" : "Decline Quotation"}
            </button>
          </div>
        </div>
      )}
    </form>
  );
}
