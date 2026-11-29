"use client";

import Link from "next/link";
import { useActionState, useMemo, useState } from "react";
import { UnsavedChangesGuard } from "@/components/forms/unsaved-changes-guard";
import { Alert } from "@/components/ui/alert";
import { Field } from "@/components/ui/field";
import { buttonClass, inputClass } from "@/components/ui/styles";
import { formatMoney } from "@/lib/money";
import { calcQuotationOption, type DiscountType, type TaxMode } from "@/lib/quotations/pricing";
import type { QuotationDetailDTO, ServiceDTO, TemplateDTO } from "@/modules/quotations";
import { saveQuotationAction, type ActionState } from "../actions";

type BuilderItem = {
  key: string;
  serviceId: string | null;
  title: string;
  description: string;
  scopeSnapshot: string;
  deliverablesSnapshot: string;
  quantity: string;
  unitPrice: string;
  costPrice: string;
  discountType: DiscountType;
  discountValue: string;
  taxRate: string;
};

type BuilderOption = {
  key: string;
  title: string;
  description: string;
  scopeOfWork: string;
  deliverables: string;
  inclusions: string;
  exclusions: string;
  deliveryTimeline: string;
  paymentTerms: string;
  isRecommended: boolean;
  adjustmentTotal: string;
  items: BuilderItem[];
};

const initial: ActionState = {};
let uid = 0;
const nextKey = (p: string) => `${p}-${++uid}`;

function emptyItem(): BuilderItem {
  return {
    key: nextKey("item"),
    serviceId: null,
    title: "",
    description: "",
    scopeSnapshot: "",
    deliverablesSnapshot: "",
    quantity: "1",
    unitPrice: "0.00",
    costPrice: "",
    discountType: "none",
    discountValue: "0",
    taxRate: "18",
  };
}

function emptyOption(title = "Standard Package"): BuilderOption {
  return {
    key: nextKey("opt"),
    title,
    description: "",
    scopeOfWork: "",
    deliverables: "",
    inclusions: "",
    exclusions: "",
    deliveryTimeline: "",
    paymentTerms: "",
    isRecommended: false,
    adjustmentTotal: "0",
    items: [emptyItem()],
  };
}

export function QuotationBuilder({
  clients,
  employees,
  services,
  templates,
  defaults,
  canSeeMargin,
  existing,
}: {
  clients: Array<{ id: string; name: string }>;
  employees: Array<{ id: string; fullName: string }>;
  services: ServiceDTO[];
  templates: TemplateDTO[];
  defaults: { currency: string; issueDate: string; validUntil: string; ownerEmployeeId: string };
  canSeeMargin: boolean;
  existing?: QuotationDetailDTO;
}) {
  const [state, action, pending] = useActionState(saveQuotationAction, initial);

  const [clientId, setClientId] = useState(existing?.client.id ?? clients[0]?.id ?? "");
  const [ownerEmployeeId, setOwnerEmployeeId] = useState(existing?.owner.id ?? defaults.ownerEmployeeId);
  const [title, setTitle] = useState(existing?.title ?? "");
  const [currency, setCurrency] = useState(existing?.currency ?? defaults.currency);
  const [issueDate, setIssueDate] = useState(existing?.issueDate ?? defaults.issueDate);
  const [validUntil, setValidUntil] = useState(existing?.validUntil ?? defaults.validUntil);
  const [taxMode, setTaxMode] = useState<TaxMode>(existing?.taxMode ?? "exclusive");
  const [templateId, setTemplateId] = useState<string>("");
  const [proposalOverview, setProposalOverview] = useState(existing?.currentVersion.proposalOverview ?? "");
  const [paymentTerms, setPaymentTerms] = useState(existing?.currentVersion.paymentTerms ?? "50% advance, 50% upon delivery.");
  const [termsAndConditions, setTermsAndConditions] = useState(existing?.currentVersion.termsAndConditions ?? "Valid until the stated expiry date.");
  const [exclusions, setExclusions] = useState(existing?.currentVersion.exclusions ?? "");
  const [notes, setNotes] = useState(existing?.currentVersion.notes ?? "");
  const [internalNotes, setInternalNotes] = useState(existing?.currentVersion.internalNotes ?? "");

  const [options, setOptions] = useState<BuilderOption[]>(() =>
    existing
      ? existing.currentVersion.options.map((o) => ({
          key: nextKey("opt"),
          title: o.title,
          description: o.description,
          scopeOfWork: o.scopeOfWork,
          deliverables: o.deliverables,
          inclusions: o.inclusions,
          exclusions: o.exclusions,
          deliveryTimeline: o.deliveryTimeline,
          paymentTerms: o.paymentTerms,
          isRecommended: o.isRecommended,
          adjustmentTotal: o.adjustmentTotal,
          items: o.items.map((i) => ({
            key: nextKey("item"),
            serviceId: i.serviceId,
            title: i.title,
            description: i.description,
            scopeSnapshot: i.scopeSnapshot,
            deliverablesSnapshot: i.deliverablesSnapshot,
            quantity: i.quantity,
            unitPrice: i.unitPrice,
            costPrice: i.costPrice ?? "",
            discountType: i.discountType,
            discountValue: i.discountValue,
            taxRate: i.taxRate,
          })),
        }))
      : [emptyOption("Standard")],
  );

  const optionPreviews = useMemo(() => {
    return options.map((opt) => {
      try {
        return {
          ok: true as const,
          calc: calcQuotationOption(
            opt.items.map((i) => ({
              quantity: i.quantity || "1",
              unitPrice: i.unitPrice || "0",
              discountType: i.discountType,
              discountValue: i.discountValue || "0",
              taxRate: i.taxRate || "0",
            })),
            opt.adjustmentTotal || "0",
            taxMode,
          ),
        };
      } catch (e) {
        return { ok: false as const, error: e instanceof Error ? e.message : "Invalid numbers" };
      }
    });
  }, [options, taxMode]);

  const addServiceToOption = (optIdx: number, serviceId: string) => {
    const srv = services.find((s) => s.id === serviceId);
    if (!srv) return;
    if (srv.templateId && !templateId) setTemplateId(srv.templateId);
    setOptions((prev) =>
      prev.map((opt, idx) => {
        if (idx !== optIdx) return opt;
        const newItem: BuilderItem = {
          key: nextKey("item"),
          serviceId: srv.id,
          title: srv.name,
          description: srv.shortDescription ?? srv.fullDescription ?? "",
          scopeSnapshot: srv.scopeSummary ?? "",
          deliverablesSnapshot: srv.deliverables ?? "",
          quantity: "1",
          unitPrice: srv.defaultPrice,
          costPrice: "",
          discountType: srv.defaultDiscountType as DiscountType,
          discountValue: srv.defaultDiscountValue,
          taxRate: srv.defaultTaxRate,
        };
        const replaceBlank = opt.items.length === 1 && !opt.items[0]!.title && opt.items[0]!.unitPrice === "0.00";
        return {
          ...opt,
          scopeOfWork: opt.scopeOfWork || srv.scopeSummary || "",
          deliverables: opt.deliverables || srv.deliverables || "",
          inclusions: opt.inclusions || srv.inclusions || "",
          exclusions: opt.exclusions || srv.exclusions || "",
          deliveryTimeline: opt.deliveryTimeline || srv.defaultDuration || "",
          items: replaceBlank ? [newItem] : [...opt.items, newItem],
        };
      }),
    );
  };

  const payload = JSON.stringify({
    clientId,
    ownerEmployeeId,
    title,
    currency,
    issueDate,
    validUntil,
    taxMode,
    templateId: templateId || null,
    proposalOverview,
    notes,
    internalNotes,
    paymentTerms,
    termsAndConditions,
    exclusions,
    options: options.map((o) => ({
      title: o.title,
      description: o.description,
      scopeOfWork: o.scopeOfWork,
      deliverables: o.deliverables,
      inclusions: o.inclusions,
      exclusions: o.exclusions,
      deliveryTimeline: o.deliveryTimeline,
      paymentTerms: o.paymentTerms,
      isRecommended: o.isRecommended,
      adjustmentTotal: o.adjustmentTotal || "0",
      items: o.items.map((i) => ({
        serviceId: i.serviceId,
        title: i.title,
        description: i.description,
        scopeSnapshot: i.scopeSnapshot,
        deliverablesSnapshot: i.deliverablesSnapshot,
        quantity: i.quantity || "1",
        unitPrice: i.unitPrice || "0",
        costPrice: canSeeMargin && i.costPrice ? i.costPrice : null,
        discountType: i.discountType,
        discountValue: i.discountValue || "0",
        taxRate: i.taxRate || "0",
      })),
    })),
  });

  return (
    <form action={action} className="flex flex-col gap-6">
      <UnsavedChangesGuard />
      {existing ? <input type="hidden" name="quotationId" value={existing.id} /> : null}
      <input type="hidden" name="payload" value={payload} />

      {state.error ? <Alert tone="error">{state.error}</Alert> : null}

      <section className="flex flex-col gap-4 rounded-2xl border border-border bg-surface p-5 shadow-[var(--elev-1)]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="m-0 text-base font-semibold">1. Client &amp; Quotation Details</h2>
          <Link href="/clients/new" className="text-xs font-medium text-primary-ink hover:underline">
            + New client
          </Link>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Field id="qb-client" label="Client" required>
            <select id="qb-client" value={clientId} onChange={(e) => setClientId(e.target.value)} required className={inputClass}>
              <option value="">Select client…</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
          <Field id="qb-title" label="Quotation title" required>
            <input
              id="qb-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
              placeholder="e.g. Website & CRM Automation Proposal"
              className={inputClass}
            />
          </Field>
          <Field id="qb-owner" label="Owner" required>
            <select id="qb-owner" value={ownerEmployeeId} onChange={(e) => setOwnerEmployeeId(e.target.value)} className={inputClass}>
              {employees.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.fullName}
                </option>
              ))}
            </select>
          </Field>
          <Field id="qb-issue" label="Quotation date" required>
            <input id="qb-issue" type="date" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} required className={inputClass} />
          </Field>
          <Field id="qb-valid" label="Valid until" required>
            <input id="qb-valid" type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} required className={inputClass} />
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field id="qb-curr" label="Currency">
              <input id="qb-curr" value={currency} onChange={(e) => setCurrency(e.target.value.toUpperCase())} maxLength={3} className={`${inputClass} uppercase`} />
            </Field>
            <Field id="qb-taxmode" label="Tax mode">
              <select id="qb-taxmode" value={taxMode} onChange={(e) => setTaxMode(e.target.value as TaxMode)} className={inputClass}>
                <option value="exclusive">Tax exclusive</option>
                <option value="inclusive">Tax inclusive</option>
              </select>
            </Field>
          </div>
          <Field id="qb-tpl" label="HTML template">
            <select id="qb-tpl" value={templateId} onChange={(e) => setTemplateId(e.target.value)} className={inputClass}>
              <option value="">Company default template</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </Field>
        </div>

        <Field id="qb-overview" label="Proposal overview">
          <textarea
            id="qb-overview"
            rows={2}
            value={proposalOverview}
            onChange={(e) => setProposalOverview(e.target.value)}
            placeholder="Summarize the client's goals and proposed solution..."
            className={inputClass}
          />
        </Field>
      </section>

      <section className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="m-0 text-base font-semibold">2. Pricing Options &amp; Services</h2>
            <p className="m-0 text-xs text-muted">Offer one package or multiple variants (e.g. Basic, Professional, Premium) for the client to choose from.</p>
          </div>
          <button
            type="button"
            onClick={() => setOptions((prev) => [...prev, emptyOption(`Option ${prev.length + 1}`)])}
            className={buttonClass("secondary", "min-h-9")}
          >
            + Add pricing option
          </button>
        </div>

        {options.map((opt, optIdx) => {
          const preview = optionPreviews[optIdx];
          return (
            <div key={opt.key} className="flex flex-col gap-4 rounded-2xl border border-border bg-surface p-5 shadow-[var(--elev-1)]">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
                <div className="flex min-w-0 flex-wrap items-center gap-3">
                  <input
                    value={opt.title}
                    onChange={(e) =>
                      setOptions((prev) => prev.map((o, i) => (i === optIdx ? { ...o, title: e.target.value } : o)))
                    }
                    aria-label={`Option ${optIdx + 1} title`}
                    placeholder="Option title (e.g. Basic)"
                    className={`${inputClass} w-full sm:w-56 font-semibold`}
                    required
                  />
                  <label className="flex items-center gap-2 text-xs font-medium text-foreground">
                    <input
                      type="checkbox"
                      checked={opt.isRecommended}
                      onChange={(e) =>
                        setOptions((prev) =>
                          prev.map((o, i) => ({
                            ...o,
                            isRecommended: i === optIdx ? e.target.checked : e.target.checked ? false : o.isRecommended,
                          })),
                        )
                      }
                      className="size-4 accent-primary"
                    />
                    Recommended
                  </label>
                </div>
                <div className="flex items-center gap-3">
                  {preview?.ok ? (
                    <span className="text-base font-bold tabular-nums text-primary-ink">
                      {formatMoney(preview.calc.grandTotalMinor, currency)}
                    </span>
                  ) : (
                    <span className="text-xs text-danger">{preview?.error}</span>
                  )}
                  {options.length > 1 ? (
                    <button
                      type="button"
                      onClick={() => setOptions((prev) => prev.filter((_, i) => i !== optIdx))}
                      className="text-xs font-medium text-danger hover:underline"
                    >
                      Remove option
                    </button>
                  ) : null}
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <Field id={`opt-${optIdx}-desc`} label="Option summary">
                  <input
                    id={`opt-${optIdx}-desc`}
                    value={opt.description}
                    onChange={(e) =>
                      setOptions((prev) => prev.map((o, i) => (i === optIdx ? { ...o, description: e.target.value } : o)))
                    }
                    className={inputClass}
                  />
                </Field>
                <Field id={`opt-${optIdx}-time`} label="Delivery timeline">
                  <input
                    id={`opt-${optIdx}-time`}
                    value={opt.deliveryTimeline}
                    onChange={(e) =>
                      setOptions((prev) => prev.map((o, i) => (i === optIdx ? { ...o, deliveryTimeline: e.target.value } : o)))
                    }
                    placeholder="e.g. 4 weeks"
                    className={inputClass}
                  />
                </Field>
                <Field id={`opt-${optIdx}-scope`} label="Scope of work">
                  <textarea
                    id={`opt-${optIdx}-scope`}
                    rows={2}
                    value={opt.scopeOfWork}
                    onChange={(e) =>
                      setOptions((prev) => prev.map((o, i) => (i === optIdx ? { ...o, scopeOfWork: e.target.value } : o)))
                    }
                    className={inputClass}
                  />
                </Field>
                <Field id={`opt-${optIdx}-deliv`} label="Deliverables">
                  <textarea
                    id={`opt-${optIdx}-deliv`}
                    rows={2}
                    value={opt.deliverables}
                    onChange={(e) =>
                      setOptions((prev) => prev.map((o, i) => (i === optIdx ? { ...o, deliverables: e.target.value } : o)))
                    }
                    className={inputClass}
                  />
                </Field>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-background p-3">
                <div className="flex min-w-0 w-full flex-wrap items-center gap-2 sm:w-auto">
                  <select
                    aria-label="Add service from catalogue"
                    defaultValue=""
                    onChange={(e) => {
                      if (e.target.value) {
                        addServiceToOption(optIdx, e.target.value);
                        e.target.value = "";
                      }
                    }}
                    className={`${inputClass} h-9 w-full sm:w-64`}
                  >
                    <option value="">+ Add from service catalogue…</option>
                    {services.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.serviceCode} · {s.name} ({s.currency} {s.defaultPrice})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() =>
                      setOptions((prev) =>
                        prev.map((o, i) => (i === optIdx ? { ...o, items: [...o.items, emptyItem()] } : o)),
                      )
                    }
                    className={buttonClass("secondary", "min-h-9 px-3 text-xs")}
                  >
                    + Custom line item
                  </button>
                </div>
              </div>

              <div className="flex flex-col gap-3">
                {opt.items.map((item, itemIdx) => {
                  const lineCalc = preview?.ok ? preview.calc.lines[itemIdx] : undefined;
                  return (
                    <div key={item.key} className="grid gap-2 rounded-xl border border-border p-3 lg:grid-cols-12">
                      <div className="lg:col-span-3">
                        <label className="text-[11px] font-medium text-muted">Item / Service</label>
                        <input
                          value={item.title}
                          onChange={(e) =>
                            setOptions((prev) =>
                              prev.map((o, i) =>
                                i === optIdx
                                  ? { ...o, items: o.items.map((it, j) => (j === itemIdx ? { ...it, title: e.target.value } : it)) }
                                  : o,
                              ),
                            )
                          }
                          required
                          placeholder="Service title"
                          className={inputClass}
                        />
                        <input
                          value={item.description}
                          onChange={(e) =>
                            setOptions((prev) =>
                              prev.map((o, i) =>
                                i === optIdx
                                  ? { ...o, items: o.items.map((it, j) => (j === itemIdx ? { ...it, description: e.target.value } : it)) }
                                  : o,
                              ),
                            )
                          }
                          placeholder="Line description"
                          className={`${inputClass} mt-1 text-xs`}
                        />
                      </div>
                      <div className="lg:col-span-1">
                        <label className="text-[11px] font-medium text-muted">Qty</label>
                        <input
                          value={item.quantity}
                          onChange={(e) =>
                            setOptions((prev) =>
                              prev.map((o, i) =>
                                i === optIdx
                                  ? { ...o, items: o.items.map((it, j) => (j === itemIdx ? { ...it, quantity: e.target.value } : it)) }
                                  : o,
                              ),
                            )
                          }
                          className={inputClass}
                        />
                      </div>
                      <div className="lg:col-span-2">
                        <label className="text-[11px] font-medium text-muted">Unit price</label>
                        <input
                          value={item.unitPrice}
                          onChange={(e) =>
                            setOptions((prev) =>
                              prev.map((o, i) =>
                                i === optIdx
                                  ? { ...o, items: o.items.map((it, j) => (j === itemIdx ? { ...it, unitPrice: e.target.value } : it)) }
                                  : o,
                              ),
                            )
                          }
                          className={inputClass}
                        />
                        {canSeeMargin ? (
                          <input
                            value={item.costPrice}
                            onChange={(e) =>
                              setOptions((prev) =>
                                prev.map((o, i) =>
                                  i === optIdx
                                    ? { ...o, items: o.items.map((it, j) => (j === itemIdx ? { ...it, costPrice: e.target.value } : it)) }
                                    : o,
                                ),
                              )
                            }
                            placeholder="Internal cost"
                            className={`${inputClass} mt-1 text-xs`}
                          />
                        ) : null}
                      </div>
                      <div className="lg:col-span-2">
                        <label className="text-[11px] font-medium text-muted">Discount</label>
                        <div className="flex gap-1">
                          <select
                            value={item.discountType}
                            onChange={(e) =>
                              setOptions((prev) =>
                                prev.map((o, i) =>
                                  i === optIdx
                                    ? { ...o, items: o.items.map((it, j) => (j === itemIdx ? { ...it, discountType: e.target.value as DiscountType } : it)) }
                                    : o,
                                ),
                              )
                            }
                            className={`${inputClass} w-20 px-1.5 text-xs`}
                          >
                            <option value="none">None</option>
                            <option value="fixed">Fixed</option>
                            <option value="percent">%</option>
                          </select>
                          <input
                            value={item.discountValue}
                            disabled={item.discountType === "none"}
                            onChange={(e) =>
                              setOptions((prev) =>
                                prev.map((o, i) =>
                                  i === optIdx
                                    ? { ...o, items: o.items.map((it, j) => (j === itemIdx ? { ...it, discountValue: e.target.value } : it)) }
                                    : o,
                                ),
                              )
                            }
                            className={inputClass}
                          />
                        </div>
                      </div>
                      <div className="lg:col-span-1">
                        <label className="text-[11px] font-medium text-muted">Tax %</label>
                        <input
                          value={item.taxRate}
                          onChange={(e) =>
                            setOptions((prev) =>
                              prev.map((o, i) =>
                                i === optIdx
                                  ? { ...o, items: o.items.map((it, j) => (j === itemIdx ? { ...it, taxRate: e.target.value } : it)) }
                                  : o,
                              ),
                            )
                          }
                          className={inputClass}
                        />
                      </div>
                      <div className="flex flex-col justify-between lg:col-span-3">
                        <div className="text-right">
                          <div className="text-[11px] text-muted">Line total (preview)</div>
                          <div className="font-semibold tabular-nums">
                            {lineCalc ? formatMoney(lineCalc.lineTotalMinor, currency) : "—"}
                          </div>
                        </div>
                        {opt.items.length > 1 ? (
                          <button
                            type="button"
                            onClick={() =>
                              setOptions((prev) =>
                                prev.map((o, i) =>
                                  i === optIdx ? { ...o, items: o.items.filter((_, j) => j !== itemIdx) } : o,
                                ),
                              )
                            }
                            className="self-end text-xs text-danger hover:underline"
                          >
                            Remove line
                          </button>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>

              {preview?.ok ? (
                <div className="flex flex-wrap items-center justify-between gap-4 border-t border-border pt-3 text-sm">
                  <div className="flex items-center gap-2">
                    <label htmlFor={`adj-${optIdx}`} className="text-xs font-medium text-muted">
                      Adjustment
                    </label>
                    <input
                      id={`adj-${optIdx}`}
                      value={opt.adjustmentTotal}
                      onChange={(e) =>
                        setOptions((prev) =>
                          prev.map((o, i) => (i === optIdx ? { ...o, adjustmentTotal: e.target.value } : o)),
                        )
                      }
                      className={`${inputClass} h-8 w-28 text-xs`}
                    />
                  </div>
                  <div className="flex flex-wrap gap-4 tabular-nums">
                    <span>Subtotal: <strong>{formatMoney(preview.calc.subtotalMinor, currency)}</strong></span>
                    <span>Discount: <strong>-{formatMoney(preview.calc.discountTotalMinor, currency)}</strong></span>
                    <span>Tax: <strong>{formatMoney(preview.calc.taxTotalMinor, currency)}</strong></span>
                    <span className="text-primary-ink">Total: <strong>{formatMoney(preview.calc.grandTotalMinor, currency)}</strong></span>
                  </div>
                </div>
              ) : null}
            </div>
          );
        })}
      </section>

      <section className="grid gap-4 rounded-2xl border border-border bg-surface p-5 shadow-[var(--elev-1)] sm:grid-cols-2">
        <Field id="qb-pay" label="Payment terms">
          <textarea id="qb-pay" rows={3} value={paymentTerms} onChange={(e) => setPaymentTerms(e.target.value)} className={inputClass} />
        </Field>
        <Field id="qb-tc" label="Terms & conditions">
          <textarea id="qb-tc" rows={3} value={termsAndConditions} onChange={(e) => setTermsAndConditions(e.target.value)} className={inputClass} />
        </Field>
        <Field id="qb-exc" label="Exclusions">
          <textarea id="qb-exc" rows={2} value={exclusions} onChange={(e) => setExclusions(e.target.value)} className={inputClass} />
        </Field>
        <Field id="qb-notes" label="Client notes">
          <textarea id="qb-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} className={inputClass} />
        </Field>
        <div className="sm:col-span-2">
          <Field id="qb-int" label="Internal notes (never shown to client)">
            <textarea id="qb-int" rows={2} value={internalNotes} onChange={(e) => setInternalNotes(e.target.value)} className={inputClass} />
          </Field>
        </div>
      </section>

      <div className="sticky bottom-3 z-10 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-surface/95 p-4 shadow-[var(--elev-2)] backdrop-blur">
        <div className="text-sm text-muted">
          {options.length} pricing {options.length === 1 ? "option" : "options"} · Totals are verified server-side on save.
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Link href={existing ? `/quotations/${existing.id}` : "/quotations"} className={buttonClass("ghost")}>
            Cancel
          </Link>
          <button type="submit" disabled={pending} className={buttonClass("primary")}>
            {pending ? "Saving…" : existing ? "Save draft & preview" : "Save Draft & Preview"}
          </button>
        </div>
      </div>
    </form>
  );
}
