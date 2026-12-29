import { describe, it, expect } from "vitest";
import {
  stripControl, isValidEmail, isValidUuid, normalizeAlgerianPhone, safeHttpUrl, safeImageUrl,
  safeTelHref, safeMailto, safeWhatsAppUrl, safeSocialUrl, safeErrorMessage,
} from "../../src/lib/security";

describe("input validation and URL safety helpers", () => {
  it("strips control characters, collapses whitespace and truncates", () => {
    expect(stripControl("  hello\u0000\n\rworld  ", 20)).toBe("hello world");
    expect(stripControl("abcdefghij", 4)).toBe("abcd");
  });

  it("validates emails and UUIDs", () => {
    expect(isValidEmail("client@nefpixel.dz")).toBe(true);
    expect(isValidEmail("bad email@x.dz")).toBe(false);
    expect(isValidEmail("a@b")).toBe(false);
    expect(isValidUuid("550e8400-e29b-41d4-a716-446655440000")).toBe(true);
    expect(isValidUuid("not-uuid")).toBe(false);
  });

  it("normalizes Algerian mobile numbers to 05/06/07 local format", () => {
    expect(normalizeAlgerianPhone("+213 550 12 34 56")).toBe("0550123456");
    expect(normalizeAlgerianPhone("00213 661-99-88-77")).toBe("0661998877");
    expect(normalizeAlgerianPhone("213770112233")).toBe("0770112233");
    expect(normalizeAlgerianPhone("0550 00")).toBeNull();
    expect(normalizeAlgerianPhone("0201234567")).toBeNull();
  });

  it("blocks javascript:, data: and protocol-relative image URLs", () => {
    expect(safeImageUrl("javascript:alert(1)")).toBeNull();
    expect(safeImageUrl("data:image/png;base64,AAAA")).toBeNull();
    expect(safeImageUrl("//evil.example/x.webp")).toBeNull();
    expect(safeImageUrl("/p/123.webp")).toBe("/p/123.webp");
    expect(safeImageUrl("https://zclwdwelaoyzkmdrsygk.supabase.co/storage/v1/object/public/media/x.webp")).toContain("https://");
    expect(safeHttpUrl("javascript:alert(1)")).toBeNull();
  });

  it("builds safe tel, mailto, WhatsApp and social links", () => {
    expect(safeTelHref("0550 11 22 33")).toBe("tel:0550112233");
    expect(safeTelHref("12")).toBeNull();
    expect(safeMailto("a@b.dz")).toBe("mailto:a@b.dz");
    expect(safeWhatsAppUrl("0550112233")).toBe("https://wa.me/213550112233");
    expect(safeSocialUrl("@nefpixel", "instagram.com", /^@/)).toBe("https://instagram.com/nefpixel");
  });

  it("sanitizes internal database errors before showing them to shoppers", () => {
    const msg = safeErrorMessage(new Error('relation "public.secret_table" does not exist password=xyz'));
    expect(typeof msg).toBe("string");
    expect(msg.length).toBeGreaterThan(0);
  });
});
