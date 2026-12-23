import { useRef, useState, type DragEvent } from "react";
import { ImageOff, ImagePlus, Loader2, Trash2, Upload } from "lucide-react";
import { errorMessage } from "../../lib/supabase";
import { fileToWebp, formatBytes, type ImageShape } from "../../lib/image";
import { uploadWebp } from "../../lib/media";
import { safeImageUrl } from "../../lib/security";
import { t } from "./i18n";

type Folder = "products" | "categories" | "brands" | "hero" | "store";

const SHAPE_COPY: Record<ImageShape, string> = {
  product: "Transparent square · trimmed · 1000 px",
  wide: "Banner · keeps aspect ratio · 1920 px",
  logo: "Logo · keeps aspect ratio · 640 px",
};

interface ImageUploadProps {
  value: string;
  onChange: (url: string) => void;
  folder: Folder;
  shape?: ImageShape;
  label?: string;
  hint?: string;
  allowUrl?: boolean;
}

export function ImageUpload({
  value,
  onChange,
  folder,
  shape = "product",
  label = t("Image"),
  hint,
  allowUrl = true,
}: ImageUploadProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<"convert" | "upload" | null>(null);
  const [drag, setDrag] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");

  const preview = safeImageUrl(value);

  async function handleFile(file: File | undefined | null) {
    if (!file || busy) return;
    setError("");
    setInfo("");
    try {
      setBusy("convert");
      const processed = await fileToWebp(file, { shape });
      setBusy("upload");
      const url = await uploadWebp(processed.blob, folder);
      onChange(url);
      setInfo(
        `WebP ${processed.width}×${processed.height} · ${formatBytes(processed.originalBytes)} → ${formatBytes(processed.blob.size)}`,
      );
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDrag(false);
    const file = event.dataTransfer.files?.[0];
    void handleFile(file);
  }

  return (
    <div className="adm-field adm-upload-field">
      <span>{label}</span>
      <div
        className={"adm-upload" + (drag ? " drag" : "") + (preview ? " has-image" : "")}
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={onDrop}
      >
        <span className="adm-upload-preview">
          {preview ? <img src={preview} alt="" /> : <ImageOff />}
        </span>
        <div className="adm-upload-body">
          <div className="adm-upload-actions">
            <button
              type="button"
              className="adm-btn ghost sm"
              disabled={Boolean(busy)}
              onClick={() => inputRef.current?.click()}
            >
              {busy ? <Loader2 className="adm-spin" /> : <Upload />}
              {busy === "convert" ? t("Converting…") : busy === "upload" ? t("Uploading…") : preview ? t("Replace image") : t("Upload image")}
            </button>
            {preview && (
              <button
                type="button"
                className="adm-btn ghost sm danger-text"
                disabled={Boolean(busy)}
                onClick={() => {
                  onChange("");
                  setInfo("");
                  setError("");
                }}
              >
                <Trash2 /> {t("Remove")}</button>
            )}
          </div>
          <small className="adm-hint">
            {t("Drop a PNG, JPG, WebP or AVIF file here — it is converted to WebP automatically.")}{" "}
            {t(SHAPE_COPY[shape])}
            {hint ? ` ${hint}` : ""}
          </small>
          {info && (
            <small className="adm-upload-info" role="status">
              {info}
            </small>
          )}
          {error && (
            <small className="adm-inline-error" role="alert">
              {error}
            </small>
          )}
        </div>
        <input
          ref={inputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/avif,image/gif,image/bmp"
          hidden
          onChange={(e) => void handleFile(e.target.files?.[0])}
        />
      </div>
      {allowUrl && (
        <input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          dir="ltr"
          placeholder="/p/123.webp or https://…"
          aria-label={t("{label} URL", { label })}
        />
      )}
    </div>
  );
}

export function GalleryUpload({
  value,
  onChange,
  folder,
  max = 6,
}: {
  value: string[];
  onChange: (next: string[]) => void;
  folder: Folder;
  max?: number;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState("");
  const [drag, setDrag] = useState(false);
  const [error, setError] = useState("");

  async function handleFiles(files: FileList | null | undefined) {
    if (!files || !files.length || busy) return;
    setError("");
    const room = Math.max(0, max - value.length);
    const list = Array.from(files).slice(0, room);
    if (!list.length) {
      setError(t("A product can show up to {max} gallery images.", { max }));
      return;
    }
    const next = [...value];
    try {
      for (let i = 0; i < list.length; i++) {
        setBusy(t("Converting {i} of {total}…", { i: i + 1, total: list.length }));
        const processed = await fileToWebp(list[i], { shape: "product" });
        setBusy(t("Uploading {i} of {total}…", { i: i + 1, total: list.length }));
        next.push(await uploadWebp(processed.blob, folder));
      }
      onChange(next);
    } catch (err) {
      setError(errorMessage(err));
      if (next.length !== value.length) onChange(next);
    } finally {
      setBusy("");
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  return (
    <div className="adm-field">
      <span>{t("Gallery ({count}/{max})", { count: value.length, max })}</span>
      <div
        className={"adm-gallery" + (drag ? " drag" : "")}
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          void handleFiles(e.dataTransfer.files);
        }}
      >
        {value.map((url, index) => {
          const safe = safeImageUrl(url);
          return (
            <div className="adm-gallery-item" key={`${url}-${index}`}>
              {safe ? <img src={safe} alt="" /> : <ImageOff />}
              <button
                type="button"
                aria-label={t("Remove gallery image {n}", { n: index + 1 })}
                disabled={Boolean(busy)}
                onClick={() => onChange(value.filter((_, i) => i !== index))}
              >
                <Trash2 />
              </button>
            </div>
          );
        })}
        {value.length < max && (
          <button
            type="button"
            className="adm-gallery-add"
            disabled={Boolean(busy)}
            onClick={() => inputRef.current?.click()}
          >
            {busy ? <Loader2 className="adm-spin" /> : <ImagePlus />}
            <span>{busy || t("Add photos")}</span>
          </button>
        )}
        <input
          ref={inputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/avif,image/gif,image/bmp"
          multiple
          hidden
          onChange={(e) => void handleFiles(e.target.files)}
        />
      </div>
      <small className="adm-hint">{t("Gallery photos are converted to WebP and shown as thumbnails on the product panel.")}</small>
      {error && (
        <small className="adm-inline-error" role="alert">
          {error}
        </small>
      )}
    </div>
  );
}
