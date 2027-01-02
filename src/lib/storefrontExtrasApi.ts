import { requirePublicSupabase } from "./supabase";
import { normalizeAlgerianPhone, stripControl } from "./security";
import type { MyAlertItem, TradeInLookupResult } from "./types";

async function compressToWebpBlobs(files: File[]): Promise<{ blob: Blob; size: number; type: string }[]> {
  if (!files.length || files.length > 4) throw new Error("Choose between 1 and 4 photos.");
  const { fileToWebp } = await import("./image");
  const out: { blob: Blob; size: number; type: string }[] = [];
  for (const file of files) {
    let p = await fileToWebp(file, { shape: "wide", maxSize: 1200, quality: 0.82 });
    if (p.blob.size > 2 * 1024 * 1024) p = await fileToWebp(file, { shape: "wide", maxSize: 960, quality: 0.68 });
    if (p.blob.size > 2 * 1024 * 1024) throw new Error("Each photo must be 2 MB or smaller after compression.");
    out.push({ blob: p.blob, size: p.blob.size, type: "image/webp" });
  }
  return out;
}

export async function uploadTradeInPhotos(files: File[]): Promise<string[]> {
  if (!files.length) return [];
  const processed = await compressToWebpBlobs(files);
  const sb = requirePublicSupabase();
  const { data, error } = await sb.rpc("request_tradein_upload_tickets", {
    p_files: processed.map((p) => ({ name: "tradein.webp", type: p.type, size: p.size })),
  });
  if (error) throw new Error(error.message);
  const paths = ((data as Record<string, unknown> | null)?.paths as string[] | undefined) || [];
  if (paths.length !== processed.length) throw new Error("Could not reserve photo upload slots.");

  const urls: string[] = [];
  for (let i = 0; i < paths.length; i++) {
    const up = await sb.storage.from("media").upload(paths[i], processed[i].blob, {
      contentType: processed[i].type,
      upsert: false,
    });
    if (up.error) throw new Error(up.error.message || "Photo upload failed.");
    urls.push(sb.storage.from("media").getPublicUrl(paths[i]).data.publicUrl);
  }
  return urls;
}

export async function submitTradeInRequest(input: {
  fullName: string;
  phone: string;
  itemType: string;
  brandModel: string;
  conditionGrade: "used_working" | "used_cosmetic" | "faulty";
  ageText?: string;
  defects?: string;
  files?: File[];
}): Promise<{ ok: boolean; reference: string; id: string; status: string }> {
  const phone = normalizeAlgerianPhone(input.phone);
  if (!phone) throw new Error("Please enter a valid Algerian mobile number (0X XX XX XX XX).");
  if (stripControl(input.fullName, 80).length < 2) throw new Error("Please enter your full name.");
  if (stripControl(input.brandModel, 140).length < 2) throw new Error("Please enter the brand and model.");

  const images = input.files && input.files.length ? await uploadTradeInPhotos(input.files) : [];
  const { data, error } = await requirePublicSupabase().rpc("submit_trade_in_request", {
    p_payload: {
      full_name: stripControl(input.fullName, 80),
      phone,
      item_type: input.itemType,
      brand_model: stripControl(input.brandModel, 140),
      condition_grade: input.conditionGrade,
      age_text: stripControl(input.ageText || "", 60),
      defects: stripControl(input.defects || "", 800),
      images,
    },
  });
  if (error) throw new Error(error.message);
  const r = (data || {}) as Record<string, unknown>;
  return {
    ok: Boolean(r.ok),
    reference: String(r.reference || ""),
    id: String(r.id || ""),
    status: String(r.status || "submitted"),
  };
}

export async function lookupTradeIn(reference: string, phone: string): Promise<TradeInLookupResult> {
  const cleanRef = stripControl(reference, 30).toUpperCase();
  const cleanPhone = normalizeAlgerianPhone(phone);
  if (!cleanRef || !cleanPhone) throw new Error("Enter a valid request reference and your phone number.");
  const { data, error } = await requirePublicSupabase().rpc("lookup_trade_in", {
    p_reference: cleanRef,
    p_phone: cleanPhone,
  });
  if (error) throw new Error(error.message);
  return data as TradeInLookupResult;
}

export async function getMyAlerts(phone: string): Promise<MyAlertItem[]> {
  const cleanPhone = normalizeAlgerianPhone(phone);
  if (!cleanPhone) throw new Error("Please enter a valid Algerian mobile number.");
  const { data, error } = await requirePublicSupabase().rpc("get_my_alerts", { p_phone: cleanPhone });
  if (error) throw new Error(error.message);
  return Array.isArray(data) ? (data as MyAlertItem[]) : [];
}

export async function voteReviewHelpful(reviewId: string): Promise<{ helpfulCount: number; voted: boolean }> {
  const { data, error } = await requirePublicSupabase().rpc("vote_review_helpful", { p_review_id: reviewId });
  if (error) throw new Error(error.message);
  const r = (data || {}) as Record<string, unknown>;
  return { helpfulCount: Number(r.helpful_count || 0), voted: Boolean(r.voted) };
}
