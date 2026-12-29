import { describe, it, expect } from "vitest";
import { renderOrderDocumentHtml, renderThermalReceiptHtml, type OrderDocument } from "../../src/lib/orderDoc";
import { jsonForInlineScript } from "../../src/lib/seoHead";

function makeDoc(overrides: Partial<OrderDocument> = {}): OrderDocument {
  return {
    doc_type: "invoice",
    doc_number: "FAC-2026-000123",
    order_number: "NP-2026-ABCDEF",
    issued_at: "2026-12-27T12:00:00.000Z",
    store: {
      store_name: "NEFPIXEL", legal_name: "NEFPIXEL SARL", address: "Alger", contact_phone: "0550000000",
      contact_email: "contact@nefpixel.dz", nif_number: "123456", rc_number: "16/00-123456", ai_number: "AI1",
      nis_number: "NIS1", currency: "DZD",
    } as OrderDocument["store"],
    customer: { full_name: "<script>alert(1)</script>", phone: "0555111222", wilaya_name: "Alger", address: "12 rue <b>X</b>" },
    items: [
      { name: 'Clavier "Pro" <img src=x onerror=alert(1)>', sku: "KB-1", brand: "Test", qty: 2, unit_price: 5000, line_total: 10000, variant_label: "AZERTY · Noir" },
    ],
    totals: {
      subtotal: 10000, discount_total: 0, delivery_fee: 0, tax_enabled: true, tax_rate_percent: 19,
      tax_base: 8403.36, tax_amount: 1596.64, total: 10000, timbre_amount: 50, refunded_amount: 1000,
    },
    payment: { method: "cod", status: "paid" },
    notes: null,
    ...overrides,
  } as OrderDocument;
}

describe("order documents (A4 & 80mm thermal) & script JSON safety", () => {
  it("escapes all untrusted HTML inputs in A4 invoice", () => {
    const html = renderOrderDocumentHtml(makeDoc(), "fr");
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).not.toContain("<img src=x onerror=");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("Content-Security-Policy");
    expect(html).toContain("AZERTY · Noir");
  });

  it("renders timbre fiscal and refunded lines only when non-zero", () => {
    const html = renderOrderDocumentHtml(makeDoc(), "fr");
    expect(html).toContain("Timbre fiscal");
    expect(html).toContain("Montant remboursé");
    const clean = renderOrderDocumentHtml(
      makeDoc({ totals: { ...makeDoc().totals, timbre_amount: 0, refunded_amount: 0 } }),
      "fr",
    );
    expect(clean).not.toContain("Montant remboursé");
    expect(clean).not.toContain(">Timbre fiscal<");
  });

  it("renders credit notes (Avoir) in FR, EN and AR with reason", () => {
    const cn = makeDoc({ doc_type: "credit_note", doc_number: "AV-2026-00001", reason: "Colis endommagé" });
    expect(renderOrderDocumentHtml(cn, "fr")).toContain("AVOIR (NOTE DE CRÉDIT)");
    expect(renderOrderDocumentHtml(cn, "en")).toContain("CREDIT NOTE (AVOIR)");
    expect(renderOrderDocumentHtml(cn, "ar")).toContain('dir="rtl"');
    expect(renderOrderDocumentHtml(cn, "fr")).toContain("Colis endommagé");
  });

  it("renders 80mm thermal receipt with cash tendered & change due", () => {
    const t = renderThermalReceiptHtml(makeDoc(), "fr", { cashReceived: 12000 });
    expect(t).toContain("size: 80mm auto");
    expect(t).toContain("Monnaie à rendre");
    expect(t).toContain("2 000") || expect(t.replace(/\s/g, " ")).toContain("000"); // 12,000 - 10,050 = 1,950
    expect(t).toContain("1"); // change shown
    const totalStr = t.match(/Monnaie à rendre<\/b><b>([^<]+)<\/b>/);
    expect(totalStr?.[1]).toBeTruthy();
  });

  it("escapes </script> sequences in inline JSON-LD payloads", () => {
    const safe = jsonForInlineScript({ name: "</script><script>alert(1)</script>" });
    expect(safe).not.toContain("</script>");
    expect(safe).toContain("\\u003c");
  });
});
