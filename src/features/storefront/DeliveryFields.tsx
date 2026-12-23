import { CalendarDays, MapPin } from "lucide-react";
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
  const free =
    settings.freeShippingThreshold > 0 && cartSubtotal >= settings.freeShippingThreshold;

  return (
    <div className="stack delivery-fields">
      {currentWilaya && (
        <div className="delivery-eta soft row">
          <CalendarDays />
          <div>
            <b>
              {eta(currentWilaya.deliveryDaysMin)} – {eta(currentWilaya.deliveryDaysMax)}
            </b>
            <small>
              {t("Délai estimé à partir d’aujourd’hui", "Estimated from today", "مدة تقديرية ابتداء من اليوم")}
            </small>
          </div>
          <strong className="end">{free ? t("Offerte", "Free", "مجاني") : money(deliveryFee)}</strong>
        </div>
      )}
      <div className="form-grid two">
        <label>
          {t("Wilaya", "Wilaya", "الولاية")}
          <select
            value={address.wilayaCode}
            onChange={(e) =>
              updateAddress({ wilayaCode: e.target.value, cityId: null, relay: false })
            }
          >
            {wilayas.map((w) => (
              <option key={w.code} value={w.code}>
                {w.code} — {wilayaName(w)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("Commune", "Municipality", "البلدية")}
          <select
            value={address.cityId ?? ""}
            required
            onChange={(e) =>
              updateAddress({ cityId: e.target.value ? Number(e.target.value) : null })
            }
          >
            <option value="" disabled>
              {t("Choisir…", "Choose…", "اختر…")}
            </option>
            {wilayaCities.map((city) => (
              <option key={city.id} value={city.id}>
                {cityName(city)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="row wrap">
        {([false, true] as const).map((relay) => (
          <button
            type="button"
            key={String(relay)}
            className={"chip " + (address.relay === relay ? "active" : "")}
            disabled={relay && !currentWilaya?.relayAvailable}
            onClick={() => updateAddress({ relay })}
          >
            <MapPin />
            {relay
              ? t("Point relais", "Relay office", "نقطة استلام")
              : t("À domicile", "Home delivery", "إلى المنزل")}
          </button>
        ))}
      </div>
      {currentWilaya?.relayAvailable && currentWilaya.relayFee !== null && (
        <small>
          {t(
            `Point relais disponible dans cette wilaya (${money(currentWilaya.relayFee)}).`,
            `Relay pickup available in this wilaya (${money(currentWilaya.relayFee)}).`,
            `الاستلام من نقطة متاح في هذه الولاية (${money(currentWilaya.relayFee)}).`,
          )}
        </small>
      )}
      {settings.freeShippingThreshold > 0 && (
        <small>
          {free
            ? t(
                "Livraison offerte sur cette commande.",
                "Free delivery unlocked for this order.",
                "التوصيل مجاني لهذا الطلب.",
              )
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
