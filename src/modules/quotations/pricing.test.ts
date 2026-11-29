import { describe, expect, it } from "vitest";
import { DEFAULT_TEMPLATE_CSS, DEFAULT_TEMPLATE_HTML, renderQuotationDocument, sanitizeHtmlFragment } from "./html";
import { calcQuotationLine, calcQuotationOption } from "./pricing";

describe("quotation pricing calculations", () => {
  it("calculates fixed discount before tax (spec example: 30,000 - 5,000 = 25,000)", () => {
    const line = calcQuotationLine(
      {
        quantity: "1",
        unitPrice: "30000",
        discountType: "fixed",
        discountValue: "5000",
        taxRate: "18",
      },
      "exclusive",
    );
    expect(line.subtotal).toBe("30000.00");
    expect(line.discountAmount).toBe("5000.00");
    expect(line.taxAmount).toBe("4500.00");
    expect(line.lineTotal).toBe("29500.00");
  });

  it("calculates percentage discount and aggregates option totals", () => {
    const opt = calcQuotationOption(
      [
        {
          quantity: "2",
          unitPrice: "10000",
          discountType: "percent",
          discountValue: "10",
          taxRate: "18",
        },
      ],
      "-500",
      "exclusive",
    );
    expect(opt.subtotal).toBe("20000.00");
    expect(opt.discountTotal).toBe("2000.00");
    expect(opt.taxTotal).toBe("3240.00");
    expect(opt.adjustmentTotal).toBe("-500.00");
    expect(opt.grandTotal).toBe("20740.00");
  });

  it("extracts tax accurately in inclusive mode", () => {
    const line = calcQuotationLine(
      {
        quantity: "1",
        unitPrice: "1180",
        discountType: "none",
        discountValue: "0",
        taxRate: "18",
      },
      "inclusive",
    );
    expect(line.taxAmount).toBe("180.00");
    expect(line.lineTotal).toBe("1180.00");
  });

  it("rejects discounts larger than subtotal and negative grand totals", () => {
    expect(() =>
      calcQuotationLine(
        { quantity: "1", unitPrice: "100", discountType: "fixed", discountValue: "150", taxRate: "0" },
        "exclusive",
      ),
    ).toThrow();
    expect(() =>
      calcQuotationOption(
        [{ quantity: "1", unitPrice: "100", discountType: "none", discountValue: "0", taxRate: "0" }],
        "-200",
        "exclusive",
      ),
    ).toThrow();
  });
});

describe("HTML template sanitization & rendering", () => {
  it("strips scripts, inline handlers, and escapes client/item values", () => {
    const cleaned = sanitizeHtmlFragment('<p onclick="alert(1)">Hello</p><script>evil()</script><a href="javascript:alert(2)">x</a>');
    expect(cleaned).not.toContain("<script>");
    expect(cleaned).not.toContain("onclick");
    expect(cleaned).not.toContain("javascript:");

    const html = renderQuotationDocument(
      { htmlContent: DEFAULT_TEMPLATE_HTML, cssContent: DEFAULT_TEMPLATE_CSS },
      {
        quotationNumber: "QUO-2026-000001",
        versionNumber: 1,
        title: '<script>alert("xss")</script>Proposal',
        issueDate: "2026-11-29",
        validUntil: "2026-12-13",
        currency: "INR",
        taxMode: "exclusive",
        company: { legalName: "Automora", displayName: "Automora", email: null, phone: null, address: null },
        client: { name: "Acme <Corp>", contactPerson: null, email: null, phone: null, address: null },
        proposalOverview: "Overview",
        paymentTerms: "50% advance",
        termsAndConditions: "Valid 14 days",
        exclusions: "",
        notes: "",
        options: [
          {
            id: "o1",
            title: "Basic",
            description: "",
            scopeOfWork: "",
            deliverables: "",
            inclusions: "",
            exclusions: "",
            deliveryTimeline: "2 weeks",
            paymentTerms: "",
            isRecommended: true,
            subtotal: "25000.00",
            discountTotal: "0.00",
            taxTotal: "0.00",
            adjustmentTotal: "0.00",
            grandTotal: "25000.00",
            items: [
              {
                title: "Web Dev",
                description: "",
                quantity: "1",
                unitPrice: "25000.00",
                discountType: "none",
                discountValue: "0",
                discountAmount: "0.00",
                taxRate: "0",
                taxAmount: "0.00",
                lineTotal: "25000.00",
              },
            ],
          },
        ],
      },
    );
    expect(html).not.toContain('<script>alert("xss")</script>');
    expect(html).toContain("&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;Proposal");
    expect(html).toContain("Acme &lt;Corp&gt;");
  });
});
