"use client";

import { useActionState, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Field } from "@/components/ui/field";
import { buttonClass, inputClass } from "@/components/ui/styles";
import type { QuotationDetailDTO } from "@/modules/quotations";
import {
  cancelQuotationAction,
  convertToProjectAction,
  issueLinkAction,
  markSentAction,
  prepareInvoiceAction,
  revokeLinkAction,
  sendEmailAction,
  sendWhatsAppAction,
  type ActionState,
} from "../../actions";

const initial: ActionState = {};

export function PublicLinkPanel({ quotation }: { quotation: QuotationDetailDTO }) {
  const [state, action, pending] = useActionState(issueLinkAction, initial);
  const [copied, setCopied] = useState(false);

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-border bg-background/50 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="m-0 text-sm font-semibold">Client quotation link</h3>
          <p className="m-0 text-xs text-muted">
            {quotation.hasActivePublicLink
              ? `Active secure link (expires ${quotation.publicLinkExpiresAt?.toLocaleDateString() ?? "after validity"}).`
              : "No active link issued yet."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <form action={action}>
            <input type="hidden" name="id" value={quotation.id} />
            <button type="submit" disabled={pending} className={buttonClass("secondary", "min-h-8 px-3 text-xs")}>
              {pending ? "Loading…" : quotation.hasActivePublicLink ? "Get / copy link" : "Generate client link"}
            </button>
          </form>
          {quotation.hasActivePublicLink && quotation.status === "draft" ? (
            <form action={markSentAction}>
              <input type="hidden" name="id" value={quotation.id} />
              <button type="submit" className={buttonClass("primary", "min-h-8 px-3 text-xs")}>
                Mark as sent
              </button>
            </form>
          ) : null}
          {quotation.hasActivePublicLink ? (
            <form action={revokeLinkAction}>
              <input type="hidden" name="id" value={quotation.id} />
              <button type="submit" className={buttonClass("danger", "min-h-8 px-3 text-xs")}>
                Revoke link
              </button>
            </form>
          ) : null}
        </div>
      </div>

      {state.error ? <Alert tone="error">{state.error}</Alert> : null}
      {state.publicUrl ? (
        <div className="flex min-w-0 flex-wrap items-center gap-2 rounded-lg border border-border bg-surface p-2.5 text-xs">
          <input readOnly value={state.publicUrl} aria-label="Public quotation URL" className={`${inputClass} h-8 min-w-0 flex-1 font-mono text-xs`} />
          <button
            type="button"
            onClick={() => {
              navigator.clipboard?.writeText(state.publicUrl!);
              setCopied(true);
            }}
            className={buttonClass("secondary", "min-h-8 px-3 text-xs")}
          >
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
      ) : null}
    </div>
  );
}

export function SendEmailPanel({ quotation }: { quotation: QuotationDetailDTO }) {
  const [state, action, pending] = useActionState(sendEmailAction, initial);
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  return (
    <form action={action} className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-4">
      <input type="hidden" name="id" value={quotation.id} />
      <input type="hidden" name="idempotencyKey" value={idempotencyKey} />
      <h3 className="m-0 text-sm font-semibold">Send via Email (attaches PDF + secure link)</h3>
      {state.error ? <Alert tone="error">{state.error}</Alert> : null}
      {state.saved ? <Alert tone="success">{state.message}</Alert> : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id="em-to" label="Client email" required>
          <input id="em-to" name="to" type="email" required defaultValue={quotation.client.email ?? ""} className={inputClass} />
        </Field>
        <Field id="em-sub" label="Subject" required>
          <input
            id="em-sub"
            name="subject"
            required
            defaultValue={`Quotation ${quotation.quotationNumber}: ${quotation.title}`}
            className={inputClass}
          />
        </Field>
      </div>
      <Field id="em-msg" label="Message" required>
        <textarea
          id="em-msg"
          name="message"
          required
          rows={3}
          defaultValue={`Hello ${quotation.client.contactPerson || quotation.client.name},\n\nPlease find attached our quotation ${quotation.quotationNumber} (${quotation.title}). You can review the options and confirm acceptance using the secure link below.`}
          className={inputClass}
        />
      </Field>
      <div>
        <button type="submit" disabled={pending} className={buttonClass("primary", "min-h-9")}>
          {pending ? "Sending email…" : "Send quotation email"}
        </button>
      </div>
    </form>
  );
}

export function SendWhatsAppPanel({
  quotation,
  whatsappConfigured,
}: {
  quotation: QuotationDetailDTO;
  whatsappConfigured: boolean;
}) {
  const [state, action, pending] = useActionState(sendWhatsAppAction, initial);
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="m-0 text-sm font-semibold">Send via Official Meta WhatsApp Cloud API</h3>
        <span
          className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
            whatsappConfigured ? "bg-success-soft text-success" : "bg-warning-soft text-warning"
          }`}
        >
          {whatsappConfigured ? "Configured" : "Not Configured"}
        </span>
      </div>

      {!whatsappConfigured ? (
        <Alert tone="warning">
          WhatsApp Cloud API is <strong>Not Configured</strong>. Set <code>WHATSAPP_PHONE_NUMBER_ID</code> and{" "}
          <code>WHATSAPP_ACCESS_TOKEN</code> (and optionally <code>WHATSAPP_APP_SECRET</code> / <code>WHATSAPP_VERIFY_TOKEN</code>) in the server environment to enable official WhatsApp sending.
        </Alert>
      ) : (
        <form action={action} className="flex flex-col gap-3">
          <input type="hidden" name="id" value={quotation.id} />
          <input type="hidden" name="idempotencyKey" value={idempotencyKey} />
          {state.error ? <Alert tone="error">{state.error}</Alert> : null}
          {state.saved ? <Alert tone="success">{state.message}</Alert> : null}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="wa-to" label="Client WhatsApp number" required hint="International format, e.g. +919820011002">
              <input id="wa-to" name="to" required defaultValue={quotation.client.phone ?? ""} className={inputClass} />
            </Field>
            <Field id="wa-tpl" label="Approved Meta template (optional)" hint="Leave blank for free-form session text.">
              <input id="wa-tpl" name="templateName" placeholder="e.g. quotation_offer_v1" className={inputClass} />
            </Field>
          </div>
          <Field id="wa-msg" label="Message" required>
            <textarea
              id="wa-msg"
              name="message"
              required
              rows={3}
              defaultValue={`Hello ${quotation.client.contactPerson || quotation.client.name}, your quotation ${quotation.quotationNumber} (${quotation.title}) is ready for review.`}
              className={inputClass}
            />
          </Field>
          <div>
            <button type="submit" disabled={pending} className={buttonClass("primary", "min-h-9")}>
              {pending ? "Sending…" : "Send on WhatsApp"}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

export function ConvertToProjectPanel({
  quotation,
  employees,
  teams,
}: {
  quotation: QuotationDetailDTO;
  employees: Array<{ id: string; fullName: string }>;
  teams: Array<{ id: string; name: string }>;
}) {
  const [state, action, pending] = useActionState(convertToProjectAction, initial);
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  return (
    <form action={action} className="flex flex-col gap-4 rounded-xl border border-primary/30 bg-primary-soft/20 p-5">
      <input type="hidden" name="id" value={quotation.id} />
      <input type="hidden" name="idempotencyKey" value={idempotencyKey} />
      <div>
        <h3 className="m-0 text-base font-semibold text-foreground">Convert accepted quotation to project</h3>
        <p className="m-0 mt-1 text-xs text-muted">
          Reuses client <strong>{quotation.client.name}</strong> and carries over the accepted option&apos;s scope, deliverables, and commercial budget.
        </p>
      </div>
      {state.error ? <Alert tone="error">{state.error}</Alert> : null}

      <div className="grid gap-3 sm:grid-cols-2">
        <Field id="cp-name" label="Project name" required>
          <input id="cp-name" name="name" required defaultValue={quotation.title} className={inputClass} />
        </Field>
        <Field id="cp-owner" label="Project owner" required>
          <select id="cp-owner" name="ownerEmployeeId" defaultValue={quotation.owner.id} className={inputClass}>
            {employees.map((e) => (
              <option key={e.id} value={e.id}>
                {e.fullName}
              </option>
            ))}
          </select>
        </Field>
        <Field id="cp-start" label="Start date">
          <input id="cp-start" name="startDate" type="date" className={inputClass} />
        </Field>
        <Field id="cp-due" label="Due date">
          <input id="cp-due" name="dueDate" type="date" className={inputClass} />
        </Field>
      </div>

      {teams.length > 0 ? (
        <fieldset className="border-0 p-0 m-0">
          <legend className="mb-1.5 text-xs font-medium text-foreground">Assign teams (optional)</legend>
          <div className="flex flex-wrap gap-3">
            {teams.map((t) => (
              <label key={t.id} className="flex items-center gap-1.5 text-sm">
                <input type="checkbox" name="teamIds" value={t.id} className="size-4 accent-primary" />
                <span>{t.name}</span>
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}

      <Field id="cp-ms" label="Initial milestones (one per line, optional)">
        <textarea id="cp-ms" name="milestones" rows={3} placeholder={"Discovery & Kickoff\nDesign Review\nProduction Launch"} className={inputClass} />
      </Field>

      <div>
        <button type="submit" disabled={pending} className={buttonClass("primary")}>
          {pending ? "Creating project…" : "Convert to Project"}
        </button>
      </div>
    </form>
  );
}

export function PrepareInvoicePanel({ quotation }: { quotation: QuotationDetailDTO }) {
  const [state, action, pending] = useActionState(prepareInvoiceAction, initial);
  const [mode, setMode] = useState<"full" | "advance">("full");

  return (
    <form action={action} className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-5">
      <input type="hidden" name="id" value={quotation.id} />
      <div>
        <h3 className="m-0 text-base font-semibold">Prepare draft invoice</h3>
        <p className="m-0 mt-1 text-xs text-muted">
          Creates a draft invoice in Finance using the accepted commercial snapshot (never issued automatically).
        </p>
      </div>
      {state.error ? <Alert tone="error">{state.error}</Alert> : null}

      <div className="grid gap-3 sm:grid-cols-3">
        <Field id="pi-mode" label="Billing structure">
          <select id="pi-mode" name="mode" value={mode} onChange={(e) => setMode(e.target.value as "full" | "advance")} className={inputClass}>
            <option value="full">Full accepted amount</option>
            <option value="advance">Advance percentage</option>
          </select>
        </Field>
        {mode === "advance" ? (
          <Field id="pi-pct" label="Advance (%)">
            <input id="pi-pct" name="advancePercent" type="number" min={1} max={99} defaultValue={50} className={inputClass} />
          </Field>
        ) : null}
        <Field id="pi-due" label="Due date (optional)">
          <input id="pi-due" name="dueDate" type="date" className={inputClass} />
        </Field>
      </div>
      <div>
        <button type="submit" disabled={pending} className={buttonClass("secondary")}>
          {pending ? "Preparing…" : "Prepare Draft Invoice"}
        </button>
      </div>
    </form>
  );
}

export function CancelQuotationForm({ quotationId }: { quotationId: string }) {
  return (
    <details className="relative">
      <summary className={buttonClass("danger", "min-h-9 cursor-pointer list-none")}>Cancel quotation</summary>
      <form
        action={cancelQuotationAction}
        className="absolute left-0 top-11 z-20 flex w-[min(18rem,85vw)] flex-col gap-2 rounded-xl border border-border bg-surface p-3 shadow-lg sm:left-auto sm:right-0"
      >
        <input type="hidden" name="id" value={quotationId} />
        <label htmlFor="cancel-reason" className="text-xs font-semibold text-foreground">
          Cancellation reason
        </label>
        <input id="cancel-reason" name="reason" required placeholder="e.g. Client postponed" className={inputClass} />
        <button type="submit" className={buttonClass("danger", "min-h-8 text-xs")}>
          Confirm cancellation
        </button>
      </form>
    </details>
  );
}
