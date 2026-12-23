import { requireSupabase } from "./supabase";

export const MEDIA_BUCKET = "media";

/** Uploads an already-encoded WebP blob to the public media bucket. */
export async function uploadWebp(blob: Blob, folder: string): Promise<string> {
  const sb = requireSupabase();
  const safeFolder = /^[a-z0-9-]+$/.test(folder) ? folder : "misc";
  const random =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().replace(/-/g, "").slice(0, 10)
      : Math.random().toString(36).slice(2, 12);
  const path = `${safeFolder}/${Date.now().toString(36)}-${random}.webp`;
  const { error } = await sb.storage.from(MEDIA_BUCKET).upload(path, blob, {
    contentType: "image/webp",
    cacheControl: "31536000",
    upsert: false,
  });
  if (error) throw new Error(error.message);
  const { data } = sb.storage.from(MEDIA_BUCKET).getPublicUrl(path);
  if (!data?.publicUrl) throw new Error("The uploaded image URL could not be created.");
  return data.publicUrl;
}
