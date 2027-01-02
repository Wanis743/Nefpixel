import { useEffect, useState, type PointerEvent as ReactPointerEvent } from "react";
import { X, ChevronLeft, ChevronRight, ZoomIn, ZoomOut, RotateCcw } from "lucide-react";
import { useStorefront } from "./StorefrontContext";

interface Props {
  images: string[];
  initialIndex: number;
  alt: string;
  onClose: () => void;
}

export default function ProductLightbox({ images, initialIndex, alt, onClose }: Props) {
  const { t } = useStorefront();
  const [index, setIndex] = useState(Math.min(Math.max(0, initialIndex), Math.max(0, images.length - 1)));
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [drag, setDrag] = useState<{ startX: number; startY: number; baseX: number; baseY: number } | null>(null);

  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, [index]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight" && images.length > 1) setIndex((i) => (i + 1) % images.length);
      else if (e.key === "ArrowLeft" && images.length > 1) setIndex((i) => (i - 1 + images.length) % images.length);
      else if (e.key === "+" || e.key === "=") setZoom((z) => Math.min(4, z + 0.5));
      else if (e.key === "-") setZoom((z) => Math.max(1, z - 0.5));
    };
    window.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [images.length, onClose]);

  function onPointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    if (zoom <= 1) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ startX: e.clientX, startY: e.clientY, baseX: pan.x, baseY: pan.y });
  }

  function onPointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    if (!drag) return;
    setPan({ x: drag.baseX + (e.clientX - drag.startX), y: drag.baseY + (e.clientY - drag.startY) });
  }

  function onPointerUp() {
    setDrag(null);
  }

  const current = images[index] || images[0];
  if (!current) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={alt}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      style={{
        position: "fixed", inset: 0, zIndex: 1200, background: "rgba(0,0,0,0.94)",
        display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
      }}
    >
      <div className="row" style={{ position: "absolute", top: 14, insetInline: 16, justifyContent: "space-between", zIndex: 2 }}>
        <div className="row" style={{ gap: 8 }}>
          <button type="button" className="chip" aria-label={t("Zoom avant", "Zoom in", "تكبير")} onClick={() => setZoom((z) => Math.min(4, z + 0.5))}>
            <ZoomIn size={16} />
          </button>
          <button type="button" className="chip" aria-label={t("Zoom arrière", "Zoom out", "تصغير")} onClick={() => { setZoom((z) => Math.max(1, z - 0.5)); if (zoom <= 1.5) setPan({ x: 0, y: 0 }); }}>
            <ZoomOut size={16} />
          </button>
          <button type="button" className="chip" onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }); }}>
            <RotateCcw size={15} /> {Math.round(zoom * 100)}%
          </button>
          {images.length > 1 && <span className="chip sm">{index + 1} / {images.length}</span>}
        </div>
        <button type="button" className="chip" aria-label={t("Fermer", "Close", "إغلاق")} onClick={onClose}>
          <X size={18} />
        </button>
      </div>

      <div
        style={{ width: "100vw", flex: 1, display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden", cursor: zoom > 1 ? (drag ? "grabbing" : "grab") : "zoom-in" }}
        onWheel={(e) => {
          e.preventDefault();
          setZoom((z) => Math.max(1, Math.min(4, z + (e.deltaY < 0 ? 0.25 : -0.25))));
        }}
        onDoubleClick={() => { if (zoom > 1) { setZoom(1); setPan({ x: 0, y: 0 }); } else setZoom(2); }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onClick={(e) => e.stopPropagation()}
      >
        <img
          src={current}
          alt={alt}
          draggable={false}
          style={{
            maxWidth: "88vw", maxHeight: "76vh", objectFit: "contain", userSelect: "none",
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transition: drag ? "none" : "transform 0.16s ease-out",
          }}
        />
      </div>

      {images.length > 1 && (
        <>
          <button type="button" className="chip" aria-label={t("Image précédente", "Previous image", "الصورة السابقة")} onClick={() => setIndex((i) => (i - 1 + images.length) % images.length)} style={{ position: "absolute", insetInlineStart: 14, top: "45%" }}>
            <ChevronLeft size={20} className="dir" />
          </button>
          <button type="button" className="chip" aria-label={t("Image suivante", "Next image", "الصورة التالية")} onClick={() => setIndex((i) => (i + 1) % images.length)} style={{ position: "absolute", insetInlineEnd: 14, top: "45%" }}>
            <ChevronRight size={20} className="dir" />
          </button>
          <div className="row wrap" style={{ gap: 6, padding: "10px 12px 14px", justifyContent: "center" }}>
            {images.map((src, i) => (
              <button key={src + i} type="button" onClick={() => setIndex(i)} style={{ padding: 0, border: i === index ? "2px solid #e92d77" : "2px solid transparent", borderRadius: 8, background: "#fff", width: 56, height: 56, overflow: "hidden", cursor: "pointer" }}>
                <img src={src} alt="" style={{ width: "100%", height: "100%", objectFit: "contain" }} />
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
