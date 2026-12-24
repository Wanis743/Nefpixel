/**
 * Shared input-validation, URL-safety and error-sanitising helpers.
 * Client checks are for UX only — every rule here is mirrored server-side.
 */

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
const PHONE_RE = /^0[5-7][0-9]{8}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CONTROL_RE = /[\u0000-\u001f\u007f]/g;

export function stripControl(value: string, maxLength = 500): string {
  return String(value ?? "")
    .replace(CONTROL_RE, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

export function isValidEmail(value: string): boolean {
  const email = value.trim();
  return email.length <= 254 && EMAIL_RE.test(email);
}

export function isValidUuid(value: string): boolean {
  return UUID_RE.test(value.trim());
}

/**
 * Normalises Algerian mobile numbers to the local 0X XX XX XX XX form so the
 * same person cannot create duplicate CRM records with +213 / 213 / 0 prefixes.
 */
export function normalizeAlgerianPhone(raw: string): string | null {
  let phone = String(raw ?? "").replace(/[\s.\-()]/g, "");
  if (phone.startsWith("+213")) phone = `0${phone.slice(4)}`;
  else if (phone.startsWith("00213")) phone = `0${phone.slice(5)}`;
  else if (phone.startsWith("213") && phone.length === 12) phone = `0${phone.slice(3)}`;
  return PHONE_RE.test(phone) ? phone : null;
}

/** Only http(s) URLs are allowed in links; relative storefront assets are allowed separately. */
export function safeHttpUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  const raw = value.trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

/** Safe image source: bundled relative path or http(s) URL. Rejects javascript:, data:, protocol-relative URLs. */
export function safeImageUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  const raw = value.trim();
  if (!raw) return null;
  if (raw.startsWith("/") && !raw.startsWith("//")) return raw;
  return safeHttpUrl(raw);
}

export function safeTelHref(phone: string): string | null {
  const digits = String(phone ?? "").replace(/[^\d+]/g, "");
  return digits.length >= 8 && digits.length <= 16 ? `tel:${digits}` : null;
}

export function safeMailto(email: string): string | null {
  return isValidEmail(email) ? `mailto:${email.trim()}` : null;
}

export function safeWhatsAppUrl(value: string): string | null {
  const digits = String(value ?? "").replace(/\D/g, "").replace(/^0/, "213");
  return digits.length >= 10 && digits.length <= 15 ? `https://wa.me/${digits}` : null;
}

export function safeSocialUrl(value: string, host: string, handlePrefix: RegExp): string | null {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  if (/^https?:\/\//i.test(raw)) return safeHttpUrl(raw);
  const handle = raw.replace(handlePrefix, "").replace(/[^A-Za-z0-9._-]/g, "");
  return handle ? `https://${host}/${handle}` : null;
}

/** Generates a high-entropy idempotency key for guest checkout submissions. */
export function createIdempotencyKey(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
    if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
      const bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    }
  } catch {
    /* fall through */
  }
  return `k-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

const CHECKOUT_IDEMPOTENCY_STORAGE_KEY = "np-checkout-idempotency";

async function checkoutFingerprint(payload: string): Promise<string> {
  try {
    if (typeof crypto !== "undefined" && crypto.subtle) {
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(payload));
      return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
    }
  } catch {
    /* restricted contexts may block Web Crypto; use the deterministic fallback */
  }
  let left = 0x811c9dc5;
  let right = 0x9e3779b9;
  for (let i = 0; i < payload.length; i++) {
    const code = payload.charCodeAt(i);
    left = Math.imul(left ^ code, 0x01000193) >>> 0;
    right = Math.imul(right ^ (code + i), 0x85ebca6b) >>> 0;
  }
  return `${payload.length.toString(36)}-${left.toString(16)}-${right.toString(16)}`;
}

/** Reuses the same key only when the submitted order payload is identical. */
export async function getCheckoutIdempotencyKey(payload: unknown): Promise<string> {
  const serialized = typeof payload === "string" ? payload : JSON.stringify(payload);
  if (typeof serialized !== "string") {
    throw new Error("The checkout request could not be prepared. Please try again.");
  }
  const fingerprint = await checkoutFingerprint(serialized);
  try {
    const raw = sessionStorage.getItem(CHECKOUT_IDEMPOTENCY_STORAGE_KEY);
    if (raw) {
      const saved = JSON.parse(raw) as { fingerprint?: string; key?: string };
      if (saved.fingerprint === fingerprint && typeof saved.key === "string" && saved.key.length >= 16) {
        return saved.key;
      }
    }
  } catch {
    /* session storage may be disabled or contain invalid data */
  }
  const key = createIdempotencyKey();
  try {
    sessionStorage.setItem(CHECKOUT_IDEMPOTENCY_STORAGE_KEY, JSON.stringify({ fingerprint, key }));
  } catch {
    /* checkout still works; only reload-safe retry protection is unavailable */
  }
  return key;
}

export function clearCheckoutIdempotencyKey(key?: string): void {
  if (!key) return;
  try {
    const raw = sessionStorage.getItem(CHECKOUT_IDEMPOTENCY_STORAGE_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw) as { key?: string };
    if (saved.key === key) sessionStorage.removeItem(CHECKOUT_IDEMPOTENCY_STORAGE_KEY);
  } catch {
    /* storage may be unavailable */
  }
}

/**
 * Messages raised deliberately by our SQL functions / Auth that are safe to
 * show to shoppers. Everything else is mapped to a generic message so raw
 * database, schema or network details never reach the browser.
 */
const SAFE_PATTERNS: RegExp[] = [
  /^Please (enter|choose|write|select)\b/i,
  /^Your bag\b/i,
  /^Only \d+ unit/i,
  /^Invalid or expired promo code\.?$/i,
  /^This promo code\b/i,
  /^The selected municipality\b/i,
  /^Relay delivery is not available/i,
  /^This payment method is not available/i,
  /^A product in your bag\b/i,
  /^Invalid quantity in bag\.?$/i,
  /^Invalid order (payload|request)\.?$/i,
  /^Too many (requests|sign-in attempts|attempts)\b/i,
  /^Order not found\.?$/i,
  /^Not authorized\.?$/i,
  /^You do not have permission\b/i,
  /^Cannot move an order\b/i,
  /^Stock cannot go below zero\b/i,
  /^A cancelled or returned order\b/i,
  /^The store must keep\b/i,
  /^Only the owner can\b/i,
  /^You cannot change your own\b/i,
  /^Profile not found\.?$/i,
  /^Invalid role\.?$/i,
  /^Product not found\.?$/i,
  /^Stock adjustment must be\b/i,
  /^Invalid stock adjustment reason\.?$/i,
  /^Enter a promo code\.?$/i,
  /^Enter a valid (image URL|work email|email|phone)\b/i,
  /^Enter your password\.?$/i,
  /^Choose a less predictable password\b/i,
  /^Staff passwords must be\b/i,
  /^Promo code not found\.?$/i,
  /^This promo code cannot be applied\b/i,
  /^This promo code is not active/i,
  /^This promo code has (expired|reached)\b/i,
  /^Your bag does not reach\b/i,
  /^This promo code does not apply\b/i,
  /^Order is already\b/i,
  /^This account does not have active staff access\.?$/i,
  /^You were signed out after\b/i,
  /^(Product|Category|Brand|Customer|Promotion|Wilaya|Municipality|Hero slide|Settings) could not be saved\b/i,
  /^Store settings (are missing|not found)\b/i,
];

const SAFE_EXACT = new Set([
  "Invalid login credentials",
  "Email not confirmed",
  "Signups not allowed for this instance",
  "User already registered",
  "Anonymous sign-ins are disabled",
  "Could not generate an order number.",
]);

interface ErrorLike {
  message?: unknown;
  code?: unknown;
  status?: unknown;
  name?: unknown;
}

function rawMessage(error: unknown): string {
  if (!error) return "";
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message || "";
  if (typeof error === "object" && "message" in error) {
    return String((error as ErrorLike).message || "");
  }
  return "";
}

function rawCode(error: unknown): string {
  if (error && typeof error === "object" && "code" in error) {
    return String((error as ErrorLike).code || "");
  }
  return "";
}

export function safeErrorMessage(error: unknown, fallback = "Something went wrong. Please try again."): string {
  const message = rawMessage(error).trim();
  const code = rawCode(error);
  const lower = message.toLowerCase();

  if (!message) return fallback;
  if (/failed to fetch|networkerror|load failed|network request failed|fetch failed/i.test(lower)) {
    return "Connection problem. Check your internet connection and try again.";
  }
  if (code === "PGRST301" || /jwt (expired|invalid)|invalid jwt/i.test(lower)) {
    return "Your session has expired. Please sign in again.";
  }
  if (code === "429" || /rate limit|too many requests|over_request_rate_limit/i.test(lower)) {
    return "Too many requests. Please wait a moment and try again.";
  }
  if (/invalid login credentials/i.test(lower)) return "Incorrect email or password.";
  if (/email not confirmed/i.test(lower)) return "This staff account has not been confirmed yet.";
  if (/signups? not allowed|signup is disabled|public account creation/i.test(lower)) {
    return "Public account creation is disabled. Customers order as guests.";
  }
  if (SAFE_EXACT.has(message)) return message;
  if (SAFE_PATTERNS.some((pattern) => pattern.test(message))) return message;

  if (code === "42501" || /row-level security|permission denied|not authorized/i.test(lower)) {
    return "You do not have permission to do that.";
  }
  if (code === "23505" || /duplicate key|already exists/i.test(lower)) {
    return "This record already exists.";
  }
  if (code === "23503") return "This record is linked to other data and cannot be changed.";
  if (code === "23514" || code === "23502" || code.startsWith("22")) {
    return "Some of the details are invalid. Please check the form and try again.";
  }
  if (code === "PGRST202" || code === "42883") {
    return "This action is not available right now. Please refresh and try again.";
  }
  if (code === "PGRST116") return "The requested record was not found.";
  return fallback;
}
