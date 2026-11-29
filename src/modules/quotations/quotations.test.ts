import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { db } from "@/db";
import { quotations } from "@/db/schema";
import { DomainError } from "@/lib/errors";
import { ALL_PERMISSION_KEYS } from "@/lib/permissions";
import { buildActor, createClient, createCompany, createEmployee, createUser, grantPermissions } from "@/test/factories";
import {
  cancelQuotation,
  convertQuotationToProject,
  createQuotationDraft,
  createQuotationRevision,
  createService,
  createServiceCategory,
  createTemplate,
  getPublicQuotationByToken,
  getQuotationDetail,
  getTemplate,
  prepareInvoiceFromQuotation,
  revokePublicLink,
  sendQuotationWhatsApp,
  submitPublicDecision,
  updateService,
  updateTemplate,
  getOrCreatePublicLink,
} from "./index";

async function setupCompanyActor(perms = ALL_PERMISSION_KEYS) {
  const company = await createCompany();
  const user = await createUser(company.id);
  const employee = await createEmployee(company.id, { userId: user.id });
  await grantPermissions(company.id, user.id, perms);
  const actor = buildActor({
    userId: user.id,
    companyId: company.id,
    employeeId: employee.id,
    permissions: new Set(perms),
  });
  return { company, user, employee, actor };
}

describe("Quotation Management end-to-end service flows", () => {
  it("protects historical quotation snapshots when catalogue prices or templates change", async () => {
    const { company, actor } = await setupCompanyActor();
    const client = await createClient(company.id, { email: "client@acme.test", phone: "+919820011002" });
    const cat = await createServiceCategory(actor, { name: "Web & Software" });
    const tpl = await createTemplate(actor, {
      name: "Web Template",
      htmlContent: "<div>{{quotation_number}} - {{client_name}} - {{pricing_options}}</div>",
    });
    const srv = await createService(actor, {
      categoryId: cat.id,
      name: "Website Development",
      defaultPrice: "30000",
      defaultDiscountType: "fixed",
      defaultDiscountValue: "5000",
      defaultTaxRate: "18",
      scopeSummary: "Initial scope",
      templateId: tpl.id,
    });

    const quo = await createQuotationDraft(actor, {
      clientId: client.id,
      title: "Acme Website",
      templateId: tpl.id,
      internalNotes: "CONFIDENTIAL MARGIN NOTE",
      options: [
        {
          title: "Basic",
          isRecommended: false,
          items: [
            {
              serviceId: srv.id,
              title: srv.name,
              quantity: "1",
              unitPrice: "30000",
              costPrice: "12000",
              discountType: "fixed",
              discountValue: "5000",
              taxRate: "0",
            },
          ],
        },
        {
          title: "Premium",
          isRecommended: true,
          items: [
            {
              serviceId: srv.id,
              title: "Premium Website",
              quantity: "1",
              unitPrice: "55000",
              costPrice: "20000",
              discountType: "none",
              discountValue: "0",
              taxRate: "0",
            },
          ],
        },
      ],
    });

    expect(quo.currentVersion.options).toHaveLength(2);
    expect(quo.currentVersion.options[0]!.grandTotal).toBe("25000.00");
    expect(quo.currentVersion.options[1]!.grandTotal).toBe("55000.00");

    // Updating service price & template creates new template version but never alters saved quotation.
    await updateService(actor, srv.id, { defaultPrice: "99000" });
    await updateTemplate(actor, tpl.id, { htmlContent: "<div>UPDATED {{quotation_number}}</div>" });
    const tplDetails = await getTemplate(actor, tpl.id);
    expect(tplDetails.versions).toHaveLength(2);

    const reloaded = await getQuotationDetail(actor, quo.id);
    expect(reloaded.currentVersion.options[0]!.grandTotal).toBe("25000.00");
  });

  it("enforces permissions, margin hiding, and cross-company isolation", async () => {
    const { company, actor } = await setupCompanyActor();
    const client = await createClient(company.id);
    const quo = await createQuotationDraft(actor, {
      clientId: client.id,
      title: "Automation Setup",
      internalNotes: "Secret internal margin",
      options: [
        {
          title: "Standard",
          items: [{ title: "AI Bot", quantity: "1", unitPrice: "20000", costPrice: "8000", discountType: "none", discountValue: "0", taxRate: "0" }],
        },
      ],
    });

    const viewer = buildActor({ companyId: company.id, permissions: new Set(["quotation.view"]) });
    const seenByViewer = await getQuotationDetail(viewer, quo.id);
    expect(seenByViewer.currentVersion.options[0]!.items[0]!.costPrice).toBeNull();

    const noPerm = buildActor({ companyId: company.id, permissions: new Set() });
    await expect(getQuotationDetail(noPerm, quo.id)).rejects.toMatchObject({ code: "FORBIDDEN" });

    const otherCo = await createCompany();
    const otherAdmin = buildActor({ companyId: otherCo.id, permissions: new Set(ALL_PERMISSION_KEYS) });
    await expect(getQuotationDetail(otherAdmin, quo.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("handles public link viewing, single-option acceptance, idempotent project conversion, and invoice prep", async () => {
    const { company, employee, actor } = await setupCompanyActor();
    const client = await createClient(company.id, { name: "Bluewave Logistics", email: "kavita@bluewave.test" });

    const quo = await createQuotationDraft(actor, {
      clientId: client.id,
      title: "Fleet Portal",
      internalNotes: "DO NOT EXPOSE PUBLICLY",
      options: [
        {
          title: "Basic",
          items: [{ title: "Core Portal", quantity: "1", unitPrice: "25000", costPrice: "9000", discountType: "none", discountValue: "0", taxRate: "0" }],
        },
        {
          title: "Professional",
          isRecommended: true,
          items: [{ title: "Full Fleet Portal", quantity: "1", unitPrice: "38000", costPrice: "15000", discountType: "none", discountValue: "0", taxRate: "0" }],
        },
      ],
    });

    // Simulate sent status + public token issuance.
    const { url } = await getOrCreatePublicLink(actor, quo.id);
    const rawToken = url.split("/q/")[1]!;
    await db.update(quotations).set({ status: "sent" }).where(eq(quotations.id, quo.id));

    const pub = await getPublicQuotationByToken(rawToken, true);
    expect(pub.status).toBe("viewed");
    expect(JSON.stringify(pub)).not.toContain("DO NOT EXPOSE PUBLICLY");
    expect(JSON.stringify(pub)).not.toContain("15000");

    const profOption = pub.options.find((o) => o.title === "Professional")!;
    // Reject selecting an option ID that does not belong to this quotation.
    await expect(
      submitPublicDecision(rawToken, { decision: "accepted", selectedOptionId: "00000000-0000-4000-8000-000000000000" }),
    ).rejects.toBeInstanceOf(DomainError);

    const decision = await submitPublicDecision(rawToken, {
      decision: "accepted",
      selectedOptionId: profOption.id,
      comment: "Approved for immediate kickoff",
    });
    expect(decision.status).toBe("accepted");

    // Second acceptance attempt must fail.
    await expect(
      submitPublicDecision(rawToken, { decision: "accepted", selectedOptionId: profOption.id }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    // Idempotent project conversion.
    const idemKey = randomUUID();
    const converted = await convertQuotationToProject(actor, quo.id, {
      name: "Bluewave Fleet Portal",
      ownerEmployeeId: employee.id,
      milestones: [{ name: "Kickoff" }],
      idempotencyKey: idemKey,
    });
    expect(converted.alreadyConverted).toBe(false);
    expect(converted.projectCode).toMatch(/^PRJ-/);

    const replayed = await convertQuotationToProject(actor, quo.id, {
      name: "Bluewave Fleet Portal",
      ownerEmployeeId: employee.id,
      milestones: [{ name: "Kickoff" }],
      idempotencyKey: idemKey,
    });
    expect(replayed.projectId).toBe(converted.projectId);
    expect(replayed.projectCode).toBe(converted.projectCode);

    // Repeating without idempotency key is refused.
    await expect(
      convertQuotationToProject(actor, quo.id, {
        name: "Duplicate",
        ownerEmployeeId: employee.id,
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    // Prepare draft invoice from accepted snapshot.
    const inv = await prepareInvoiceFromQuotation(actor, quo.id, { mode: "full" });
    expect(inv.invoiceId).toBeTruthy();
  });

  it("supports revisions, link revocation, cancellation, and explicit unconfigured WhatsApp failure", async () => {
    const { company, actor } = await setupCompanyActor();
    const client = await createClient(company.id, { phone: "+919820011002" });
    const quo = await createQuotationDraft(actor, {
      clientId: client.id,
      title: "SEO Retainer",
      options: [{ title: "Monthly", items: [{ title: "SEO", quantity: "1", unitPrice: "15000", discountType: "none", discountValue: "0", taxRate: "18" }] }],
    });

    // Unconfigured WhatsApp fails explicitly without changing status.
    await expect(
      sendQuotationWhatsApp(actor, quo.id, { to: "+919820011002", message: "Please review" }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    const { url } = await getOrCreatePublicLink(actor, quo.id);
    const rawToken = url.split("/q/")[1]!;
    await db.update(quotations).set({ status: "sent" }).where(eq(quotations.id, quo.id));

    await revokePublicLink(actor, quo.id);
    await expect(getPublicQuotationByToken(rawToken)).rejects.toMatchObject({ code: "NOT_FOUND" });

    const rev = await createQuotationRevision(actor, quo.id);
    expect(rev.status).toBe("draft");
    expect(rev.currentVersion.versionNumber).toBe(2);
    expect(rev.versions).toHaveLength(2);

    const cancelled = await cancelQuotation(actor, quo.id, "Client chose different vendor");
    expect(cancelled.status).toBe("cancelled");
  });
});
