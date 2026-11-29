"use client";

import { useActionState } from "react";
import { Alert } from "@/components/ui/alert";
import { Field } from "@/components/ui/field";
import { buttonClass, inputClass } from "@/components/ui/styles";
import type { ServiceCategoryDTO, ServiceDTO, TemplateDTO } from "@/modules/quotations";
import { createCategoryAction, createServiceAction, updateServiceAction, type ActionState } from "../actions";

const initial: ActionState = {};

export function CategoryForm() {
  const [state, action, pending] = useActionState(createCategoryAction, initial);
  return (
    <form action={action} className="flex flex-wrap items-end gap-3">
      <div className="min-w-[220px] flex-1">
        <Field id="cat-name" label="New category name" required>
          <input id="cat-name" name="name" required maxLength={100} placeholder="e.g. Web & Software" className={inputClass} />
        </Field>
      </div>
      <div className="w-28">
        <Field id="cat-sort" label="Sort order">
          <input id="cat-sort" name="sortOrder" type="number" defaultValue={0} min={0} className={inputClass} />
        </Field>
      </div>
      <button type="submit" disabled={pending} className={buttonClass("secondary", "min-h-10")}>
        {pending ? "Adding…" : "Add category"}
      </button>
      {state.error ? <Alert tone="error">{state.error}</Alert> : null}
      {state.saved ? <Alert tone="success">{state.message}</Alert> : null}
    </form>
  );
}

export function ServiceForm({
  categories,
  templates,
  service,
}: {
  categories: ServiceCategoryDTO[];
  templates: TemplateDTO[];
  service?: ServiceDTO;
}) {
  const [state, action, pending] = useActionState(service ? updateServiceAction : createServiceAction, initial);
  const p = service ? `srv-${service.id}-` : "srv-new-";

  return (
    <form action={action} className="flex flex-col gap-4">
      {service ? <input type="hidden" name="id" value={service.id} /> : null}
      {state.error ? <Alert tone="error">{state.error}</Alert> : null}
      {state.saved ? <Alert tone="success">{state.message}</Alert> : null}

      <div className="grid gap-3 sm:grid-cols-3">
        <Field id={`${p}name`} label="Service name" required>
          <input id={`${p}name`} name="name" required defaultValue={service?.name ?? ""} maxLength={160} className={inputClass} />
        </Field>
        {!service ? (
          <Field id={`${p}code`} label="Service code" hint="Optional (auto-generated if blank)">
            <input id={`${p}code`} name="serviceCode" placeholder="SRV-0001" maxLength={40} className={`${inputClass} uppercase`} />
          </Field>
        ) : null}
        <Field id={`${p}cat`} label="Category">
          <select id={`${p}cat`} name="categoryId" defaultValue={service?.categoryId ?? ""} className={inputClass}>
            <option value="">Uncategorized</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
        <Field id={`${p}ptype`} label="Pricing type">
          <select id={`${p}ptype`} name="pricingType" defaultValue={service?.pricingType ?? "fixed"} className={inputClass}>
            <option value="fixed">Fixed Price</option>
            <option value="starting_from">Starting From</option>
            <option value="hourly">Hourly</option>
            <option value="monthly">Monthly</option>
            <option value="custom">Custom Price</option>
          </select>
        </Field>
        <Field id={`${p}price`} label="Default price">
          <input id={`${p}price`} name="defaultPrice" defaultValue={service?.defaultPrice ?? "0.00"} className={inputClass} />
        </Field>
        <Field id={`${p}curr`} label="Currency">
          <input id={`${p}curr`} name="currency" defaultValue={service?.currency ?? "INR"} maxLength={3} className={`${inputClass} uppercase`} />
        </Field>
        <Field id={`${p}dtype`} label="Default discount">
          <select id={`${p}dtype`} name="defaultDiscountType" defaultValue={service?.defaultDiscountType ?? "none"} className={inputClass}>
            <option value="none">None</option>
            <option value="percent">Percentage (%)</option>
            <option value="fixed">Fixed amount</option>
          </select>
        </Field>
        <Field id={`${p}dval`} label="Discount value">
          <input id={`${p}dval`} name="defaultDiscountValue" defaultValue={service?.defaultDiscountValue ?? "0"} className={inputClass} />
        </Field>
        <Field id={`${p}tax`} label="Tax rate (%)">
          <input id={`${p}tax`} name="defaultTaxRate" defaultValue={service?.defaultTaxRate ?? "0"} className={inputClass} />
        </Field>
        <Field id={`${p}dur`} label="Default timeline">
          <input id={`${p}dur`} name="defaultDuration" defaultValue={service?.defaultDuration ?? ""} placeholder="e.g. 4 weeks" className={inputClass} />
        </Field>
        <Field id={`${p}tpl`} label="Linked HTML template">
          <select id={`${p}tpl`} name="templateId" defaultValue={service?.templateId ?? ""} className={inputClass}>
            <option value="">Default template</option>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </Field>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <Field id={`${p}short`} label="Short description">
          <input id={`${p}short`} name="shortDescription" defaultValue={service?.shortDescription ?? ""} className={inputClass} />
        </Field>
        <Field id={`${p}full`} label="Full description">
          <textarea id={`${p}full`} name="fullDescription" rows={2} defaultValue={service?.fullDescription ?? ""} className={inputClass} />
        </Field>
        <Field id={`${p}scope`} label="Reusable scope">
          <textarea id={`${p}scope`} name="scopeSummary" rows={2} defaultValue={service?.scopeSummary ?? ""} className={inputClass} />
        </Field>
        <Field id={`${p}deliv`} label="Reusable deliverables">
          <textarea id={`${p}deliv`} name="deliverables" rows={2} defaultValue={service?.deliverables ?? ""} className={inputClass} />
        </Field>
        <Field id={`${p}inc`} label="Inclusions">
          <textarea id={`${p}inc`} name="inclusions" rows={2} defaultValue={service?.inclusions ?? ""} className={inputClass} />
        </Field>
        <Field id={`${p}exc`} label="Exclusions">
          <textarea id={`${p}exc`} name="exclusions" rows={2} defaultValue={service?.exclusions ?? ""} className={inputClass} />
        </Field>
      </div>

      <Field id={`${p}terms`} label="Service commercial terms">
        <textarea id={`${p}terms`} name="commercialTerms" rows={2} defaultValue={service?.commercialTerms ?? ""} className={inputClass} />
      </Field>

      <div>
        <button type="submit" disabled={pending} className={buttonClass("primary")}>
          {pending ? "Saving…" : service ? "Save service" : "Add service"}
        </button>
      </div>
    </form>
  );
}
