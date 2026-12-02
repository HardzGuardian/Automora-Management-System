import Link from "next/link";
import { FilterBar } from "@/components/ui/filter-bar";
import { ControlPanel } from "@/components/ui/odoo";
import { SectionCard } from "@/components/ui/section-card";
import { StatusBadge } from "@/components/ui/status-badge";
import { buttonClass, inputClass } from "@/components/ui/styles";
import { requireActor } from "@/lib/auth/require-actor";
import { formatMoney, toMinor } from "@/lib/money";
import { can } from "@/lib/permissions";
import { listServiceCategories, listServices, listTemplates } from "@/modules/quotations";
import { toggleServiceArchiveAction, updateCategoryFormAction } from "../actions";
import { CategoryForm, ServiceForm } from "./service-forms";

export const metadata = { title: "Service Catalogue" };

export default async function ServiceCataloguePage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; categoryId?: string; archived?: string }>;
}) {
  const actor = await requireActor();
  if (!can(actor, "quotation.view") && !can(actor, "quotation.manage_services")) {
    return <p className="rounded-lg border border-border bg-surface p-5 text-muted">You do not have access to the service catalogue.</p>;
  }

  const sp = await searchParams;
  const includeArchived = sp.archived === "1";
  const canManage = can(actor, "quotation.manage_services");

  const [categories, { rows: services }, templates] = await Promise.all([
    listServiceCategories(actor, includeArchived),
    listServices(actor, { search: sp.q, categoryId: sp.categoryId || undefined, includeArchived, pageSize: 100 }),
    listTemplates(actor),
  ]);
  const activeCategories = categories.filter((c) => !c.archived);

  return (
    <div className="flex flex-col gap-5">
      <ControlPanel
        crumbs={[{ label: "Quotations", href: "/quotations" }, { label: "Service catalogue" }]}
        description="Reusable Automora services, default pricing, scope, deliverables, and linked HTML templates."
        actions={
          <div className="flex flex-wrap gap-2">
            <Link href="/quotations" className={buttonClass("secondary", "min-h-9")}>
              Back to quotations
            </Link>
            <Link
              href={includeArchived ? "/quotations/services" : "/quotations/services?archived=1"}
              className={buttonClass("ghost", "min-h-9")}
            >
              {includeArchived ? "Hide archived" : "Show archived"}
            </Link>
          </div>
        }
        filters={
          <FilterBar label="Filter services">
            <input key={`q-${sp.q ?? ""}`} name="q" type="search" defaultValue={sp.q} placeholder="Search services" aria-label="Search services" className={`${inputClass} h-9 w-full sm:w-48`} />
            <select key={`cat-${sp.categoryId ?? ""}`} name="categoryId" defaultValue={sp.categoryId ?? ""} aria-label="Filter by category" className={`${inputClass} h-9 w-full sm:w-44`}>
              <option value="">All categories</option>
              {activeCategories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </FilterBar>
        }
      />

      {canManage ? (
        <SectionCard title="Categories" count={categories.length}>
          <div className="flex flex-col gap-2">
            {categories.map((c) => (
              <details key={c.id} className="rounded-lg border border-border bg-background/60 px-3 py-2">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-xs font-medium text-foreground">
                  <span>
                    {c.name} <span className="text-muted">· order {c.sortOrder}</span>
                    {c.archived ? <span className="ml-2 text-warning">(Archived)</span> : null}
                  </span>
                  <span className="text-primary-ink hover:underline">Edit</span>
                </summary>
                <div className="mt-2 flex flex-wrap items-end gap-2 border-t border-border pt-2">
                  <form action={updateCategoryFormAction} className="flex flex-wrap items-end gap-2">
                    <input type="hidden" name="id" value={c.id} />
                    <label className="flex flex-col gap-1 text-xs text-muted">
                      Name
                      <input name="name" required maxLength={100} defaultValue={c.name} className={`${inputClass} h-8 text-xs`} />
                    </label>
                    <label className="flex flex-col gap-1 text-xs text-muted">
                      Order
                      <input name="sortOrder" type="number" min={0} defaultValue={c.sortOrder} className={`${inputClass} h-8 w-20 text-xs`} />
                    </label>
                    <button type="submit" className={buttonClass("secondary", "min-h-8 px-3 text-xs")}>
                      Save
                    </button>
                  </form>
                  <form action={updateCategoryFormAction}>
                    <input type="hidden" name="id" value={c.id} />
                    <input type="hidden" name="archived" value={c.archived ? "0" : "1"} />
                    <button type="submit" className={buttonClass("secondary", "min-h-8 px-3 text-xs")}>
                      {c.archived ? "Restore" : "Archive"}
                    </button>
                  </form>
                </div>
              </details>
            ))}
          </div>
          <CategoryForm />
        </SectionCard>
      ) : null}

      {canManage ? (
        <SectionCard title="Add service">
          <ServiceForm categories={activeCategories} templates={templates} />
        </SectionCard>
      ) : null}

      <SectionCard title="Services" count={services.length}>
        {services.length === 0 ? (
          <p className="text-sm text-muted">No services match this view.</p>
        ) : (
          <div className="flex flex-col gap-3">
            {services.map((s) => (
              <details key={s.id} className="rounded-xl border border-border bg-background/50 p-4">
                <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-3">
                  <div>
                    <span className="font-mono text-xs text-muted">{s.serviceCode}</span>{" "}
                    <span className="font-semibold text-foreground">{s.name}</span>
                    {s.categoryName ? <span className="ml-2 text-xs text-muted">· {s.categoryName}</span> : null}
                    {s.shortDescription ? <div className="text-xs text-muted">{s.shortDescription}</div> : null}
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-semibold tabular-nums text-primary-ink">
                      {formatMoney(toMinor(s.defaultPrice), s.currency)}
                    </span>
                    <StatusBadge status={s.status} />
                  </div>
                </summary>
                <div className="mt-4 border-t border-border pt-4">
                  {canManage ? (
                    <div className="flex flex-col gap-4">
                      <ServiceForm categories={categories} templates={templates} service={s} />
                      <form action={toggleServiceArchiveAction}>
                        <input type="hidden" name="id" value={s.id} />
                        {s.archived ? <input type="hidden" name="restore" value="1" /> : null}
                        <button type="submit" className={buttonClass("secondary", "min-h-8 px-3 text-xs")}>
                          {s.archived ? "Restore service" : "Archive service"}
                        </button>
                      </form>
                    </div>
                  ) : (
                    <div className="text-sm text-body">
                      {s.scopeSummary ? <p className="whitespace-pre-wrap">{s.scopeSummary}</p> : null}
                      {s.deliverables ? <p className="whitespace-pre-wrap text-muted">{s.deliverables}</p> : null}
                    </div>
                  )}
                </div>
              </details>
            ))}
          </div>
        )}
      </SectionCard>
    </div>
  );
}
