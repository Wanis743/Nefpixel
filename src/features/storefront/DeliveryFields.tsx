import { CalendarDays, MapPin, Store } from "lucide-react";
import { useStorefront } from "./StorefrontContext";
import { formatDate } from "../../lib/format";

export default function DeliveryFields() {
  const {
    address,
    updateAddress,
    wilayas,
    cities,
    currentWilaya,
    deliveryFee,
    settings,
    cartSubtotal,
    t,
    langKey,
    money,
  } = useStorefront();

  const isPickup = Boolean(address.pickup);
  const wilayaCities = cities.filter((c) => c.wilayaCode === address.wilayaCode);
  const cityName = (city: (typeof cities)[number]) =>
    langKey === "ar" ? city.nameAr : langKey === "en" ? city.nameEn : city.nameFr;
  const wilayaName = (w: (typeof wilayas)[number]) =>
    langKey === "ar" ? w.nameAr : langKey === "en" ? w.nameEn : w.nameFr;

  const eta = (days: number) => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return formatDate(d, langKey, { day: "numeric", month: "short" });
  };
  const free = settings.freeShippingThreshold > 0 && cartSubtotal >= settings.freeShippingThreshold;
  const mode = isPickup ? "pickup" : address.relay ? "relay" : "home";

  return (
    <div className="stack delivery-fields">
      <div className="row wrap" style={{ gap: 8 }}>
        <button
          type="button"
          className={"chip " + (mode === "home" ? "active" : "")}
          onClick={() => updateAddress({ relay: false, pickup: false })}
        >
          <MapPin />
          {t("À domicile", "Home delivery", "إلى المنزل")}
        </button>
        <button
          type="button"
          className={"chip " + (mode === "relay" ? "active" : "")}
          disabled={!currentWilaya?.relayAvailable}
          onClick={() => updateAddress({ relay: true, pickup: false })}
        >
          <MapPin />
          {t("Point relais", "Relay office", "نقطة استلام")}
        </button>
        {settings.pickupEnabled && (
          <button
            type="button"
            className={"chip " + (mode === "pickup" ? "active" : "")}
            onClick={() => updateAddress({ pickup: true, relay: false })}
          >
            <Store />
            {t("Retrait en magasin (gratuit)", "Store pickup (free)", "استلام من المحل (مجاني)")}
          </button>
        )}
      </div>

      {isPickup ? (
        <div className="delivery-eta soft row" style={{ padding: 12 }}>
          <Store />
          <div>
            <b>{settings.storeName} — {t("Retrait gratuit", "Free pickup", "استلام مجاني")}</b>
            <small>{settings.address || "Alger"} · {settings.supportHours || t("Voir Contact pour les horaires", "See Contact page for hours", "راجع صفحة الاتصال لمواعيد العمل")}</small>
            {settings.pickupInstructions && <small>{settings.pickupInstructions}</small>}
          </div>
          <strong className="end">{t("Gratuit", "Free", "مجاني")}</strong>
        </div>
      ) : (
        <>
          {currentWilaya && (
            <div className="delivery-eta soft row">
              <CalendarDays />
              <div>
                <b>{eta(currentWilaya.deliveryDaysMin)} – {eta(currentWilaya.deliveryDaysMax)}</b>
                <small>{t("Délai estimé à partir d’aujourd’hui", "Estimated from today", "مدة تقديرية ابتداء من اليوم")}</small>
              </div>
              <strong className="end">{free ? t("Offerte", "Free", "مجاني") : money(deliveryFee)}</strong>
            </div>
          )}
          <div className="form-grid two">
            <label>
              {t("Wilaya", "Wilaya", "الولاية")}
              <select value={address.wilayaCode} onChange={(e) => updateAddress({ wilayaCode: e.target.value, cityId: null, relay: false })}>
                {wilayas.map((w) => (
                  <option key={w.code} value={w.code}>
                    {w.code} — {wilayaName(w)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t("Commune", "Municipality", "البلدية")}
              <select value={address.cityId ?? ""} required onChange={(e) => updateAddress({ cityId: e.target.value ? Number(e.target.value) : null })}>
                <option value="" disabled>{t("Choisir…", "Choose…", "اختر…")}</option>
                {wilayaCities.map((city) => (
                  <option key={city.id} value={city.id}>{cityName(city)}</option>
                ))}
              </select>
            </label>
          </div>
        </>
      )}
      {mode === "relay" && currentWilaya?.relayAvailable && currentWilaya.relayFee !== null && (
        <small>
          {t(
            `Point relais disponible dans cette wilaya (${money(currentWilaya.relayFee)}).`,
            `Relay pickup available in this wilaya (${money(currentWilaya.relayFee)}).`,
            `الاستلام من نقطة متاح في هذه الولاية (${money(currentWilaya.relayFee)}).`,
          )}
        </small>
      )}
      {settings.freeShippingThreshold > 0 && !isPickup && (
        <small>
          {free
            ? t("Livraison offerte sur cette commande.", "Free delivery unlocked for this order.", "التوصيل مجاني لهذا الطلب.")
            : t(
                `Livraison offerte dès ${money(settings.freeShippingThreshold)} d’achat.`,
                `Free delivery from ${money(settings.freeShippingThreshold)}.`,
                `التوصيل مجاني ابتداء من ${money(settings.freeShippingThreshold)}.`,
              )}
        </small>
      )}
    </div>
  );
}
