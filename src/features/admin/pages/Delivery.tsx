import { useMemo, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Clock,
  Pencil,
  Plus,
  Search,
  Trash2,
  Truck,
  X,
} from "lucide-react";
import {
  deleteCity,
  fetchAllCities,
  fetchAllWilayas,
  saveCity,
  saveWilaya,
  type WilayaInput,
} from "../../../lib/adminApi";
import { formatMoney, formatNumber } from "../../../lib/format";
import { errorMessage } from "../../../lib/supabase";
import type { City, Wilaya } from "../../../lib/types";
import { useToast } from "../../../components/Toast";
import { Badge, ConfirmDialog, Drawer, EmptyState, ErrorBlock, KpiCard, LoadingBlock, PageHeader, Pagination } from "../ui";
import { adminLang, t } from "../i18n";
import DeliveryDispatchPanel from "../components/DeliveryDispatchPanel";

const PAGE_SIZE = 12;

export default function Delivery() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [form, setForm] = useState<Wilaya | "new" | null>(null);

  const wilayasQuery = useQuery({ queryKey: ["admin", "wilayas"], queryFn: fetchAllWilayas });
  const citiesQuery = useQuery({ queryKey: ["admin", "cities"], queryFn: fetchAllCities });

  const wilayas = wilayasQuery.data ?? [];
  const cities = citiesQuery.data ?? [];
  const cityCount = useMemo(() => {
    const map = new Map<string, number>();
    for (const city of cities) map.set(city.wilayaCode, (map.get(city.wilayaCode) ?? 0) + 1);
    return map;
  }, [cities]);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return wilayas.filter((w) => {
      if (!term) return true;
      return [w.code, w.nameFr, w.nameEn, w.nameAr].join(" ").toLowerCase().includes(term);
    });
  }, [wilayas, search]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const visible = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const activeWilayas = wilayas.filter((w) => w.isActive);
  const relayCoverage = activeWilayas.filter((w) => w.relayAvailable).length;
  const avgHomeFee = activeWilayas.length
    ? activeWilayas.reduce((sum, w) => sum + w.homeFee, 0) / activeWilayas.length
    : 0;

  const header = (
    <>
    <PageHeader
      title={t("Delivery")}
      subtitle={t("Wilayas, municipalities, fees and delivery estimates. Checkout reads these rules live.")}
      actions={
        <button type="button" className="adm-btn primary" onClick={() => setForm("new")}>
          <Plus /> {t("Add wilaya")}</button>
      }
    />
      <DeliveryDispatchPanel />
    </>
  );

  if (wilayasQuery.isLoading || citiesQuery.isLoading) {
    return (
      <>
        {header}
        <LoadingBlock label={t("Loading delivery network…")} variant="kpi-table" />
      </>
    );
  }
  if (wilayasQuery.isError || citiesQuery.isError) {
    return (
      <>
        {header}
        <ErrorBlock
          message={errorMessage(wilayasQuery.error ?? citiesQuery.error)}
          onRetry={() => {
            void wilayasQuery.refetch();
            void citiesQuery.refetch();
          }}
        />
      </>
    );
  }

  return (
    <>
      {header}
      <section className="adm-kpi-grid">
        <KpiCard label={t("Active wilayas")} value={formatNumber(activeWilayas.length, adminLang())} hint={`${wilayas.length} configured`} />
        <KpiCard label={t("Relay coverage")} value={formatNumber(relayCoverage, adminLang())} hint={t("Wilayas with relay pickup")} />
        <KpiCard label={t("Municipalities")} value={formatNumber(cities.length, adminLang())} hint={t("Across all wilayas")} />
        <KpiCard label={t("Avg. home fee")} value={formatMoney(avgHomeFee, adminLang())} hint={t("Active wilayas")} />
      </section>

      <div className="adm-card adm-toolbar-card">
        <div className="adm-toolbar">
          <div className="adm-search">
            <Search />
            <input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder={t("Search wilaya code or name…")}
              aria-label={t("Search wilayas")}
            />
            {search && (
              <button type="button" aria-label={t("Clear search")} onClick={() => setSearch("")}>
                <X />
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="adm-card adm-table-card">
        {visible.length === 0 ? (
          <EmptyState icon={<Truck />} title={t("No wilayas match your search")} message={t("Try a different code or name.")} />
        ) : (
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead>
                <tr>
                  <th>{t("Wilaya")}</th>
                  <th>{t("Home delivery")}</th>
                  <th>{t("Relay office")}</th>
                  <th>{t("Delivery time")}</th>
                  <th>{t("Municipalities")}</th>
                  <th>{t("Status")}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {visible.map((wilaya) => (
                  <tr key={wilaya.code}>
                    <td>
                      <b>
                        {wilaya.code} · {wilaya.nameFr}
                      </b>
                      <small>
                        {wilaya.nameEn} · {wilaya.nameAr}
                      </small>
                    </td>
                    <td>
                      <b>{formatMoney(wilaya.homeFee, adminLang())}</b>
                    </td>
                    <td>
                      {wilaya.relayAvailable && wilaya.relayFee !== null ? (
                        <>
                          <b>{formatMoney(wilaya.relayFee, adminLang())}</b>
                          <small>{t("Available")}</small>
                        </>
                      ) : (
                        <Badge tone="gray">{t("Not available")}</Badge>
                      )}
                    </td>
                    <td>
                      <span className="row">
                        <Clock /> {wilaya.deliveryDaysMin}–{wilaya.deliveryDaysMax} days
                      </span>
                    </td>
                    <td>{cityCount.get(wilaya.code) ?? 0}</td>
                    <td>
                      {wilaya.isActive ? <Badge tone="green">{t("Active")}</Badge> : <Badge tone="gray">{t("Hidden")}</Badge>}
                    </td>
                    <td className="adm-cell-actions">
                      <button type="button" className="adm-icon-btn" aria-label={`Edit ${wilaya.nameFr}`} onClick={() => setForm(wilaya)}>
                        <Pencil />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pagination page={currentPage} pageCount={pageCount} total={filtered.length} onChange={setPage} />
      </div>

      <Drawer
        open={Boolean(form)}
        onClose={() => setForm(null)}
        title={form === "new" ? t("Add wilaya") : form ? `Edit ${form.code} · ${form.nameFr}` : t("Wilaya")}
        subtitle={t("Fees, timing, availability and municipalities for this delivery zone.")}
        wide
      >
        {form && (
          <WilayaEditor
            key={form === "new" ? "new" : form.code}
            wilaya={form === "new" ? null : form}
            cities={form === "new" ? [] : cities.filter((c) => c.wilayaCode === form.code)}
            onCancel={() => setForm(null)}
            onSaved={() => {
              setForm(null);
              void queryClient.invalidateQueries({ queryKey: ["admin", "wilayas"] });
              void queryClient.invalidateQueries({ queryKey: ["storefront"] });
              toast.push(form === "new" ? t("Wilaya created.") : t("Delivery zone updated."));
            }}
          />
        )}
      </Drawer>
    </>
  );
}

function WilayaEditor({
  wilaya,
  cities,
  onCancel,
  onSaved,
}: {
  wilaya: Wilaya | null;
  cities: City[];
  onCancel: () => void;
  onSaved: () => void;
}) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [code, setCode] = useState(wilaya?.code ?? "");
  const [nameFr, setNameFr] = useState(wilaya?.nameFr ?? "");
  const [nameEn, setNameEn] = useState(wilaya?.nameEn ?? "");
  const [nameAr, setNameAr] = useState(wilaya?.nameAr ?? "");
  const [homeFee, setHomeFee] = useState(String(wilaya?.homeFee ?? "1000"));
  const [relayAvailable, setRelayAvailable] = useState(wilaya?.relayAvailable ?? false);
  const [relayFee, setRelayFee] = useState(wilaya?.relayFee !== null && wilaya?.relayFee !== undefined ? String(wilaya.relayFee) : "");
  const [daysMin, setDaysMin] = useState(String(wilaya?.deliveryDaysMin ?? 3));
  const [daysMax, setDaysMax] = useState(String(wilaya?.deliveryDaysMax ?? 7));
  const [isActive, setIsActive] = useState(wilaya?.isActive ?? true);
  const [sortOrder, setSortOrder] = useState(String(wilaya?.sortOrder ?? 0));
  const [error, setError] = useState("");

  const [cityFr, setCityFr] = useState("");
  const [cityEn, setCityEn] = useState("");
  const [cityAr, setCityAr] = useState("");
  const [cityError, setCityError] = useState("");
  const [deleteCityTarget, setDeleteCityTarget] = useState<City | null>(null);

  const saveMutation = useMutation({
    mutationFn: (input: WilayaInput) => saveWilaya(input, !wilaya),
    onSuccess: onSaved,
    onError: (err) => setError(errorMessage(err)),
  });

  const cityAddMutation = useMutation({
    mutationFn: () =>
      saveCity({
        wilayaCode: wilaya?.code ?? code,
        nameFr: cityFr.trim(),
        nameEn: cityEn.trim() || cityFr.trim(),
        nameAr: cityAr.trim() || cityFr.trim(),
        sortOrder: cities.length + 1,
      }),
    onSuccess: () => {
      setCityFr("");
      setCityEn("");
      setCityAr("");
      setCityError("");
      toast.push(t("Municipality added."));
      void queryClient.invalidateQueries({ queryKey: ["admin", "cities"] });
      void queryClient.invalidateQueries({ queryKey: ["storefront"] });
    },
    onError: (err) => setCityError(errorMessage(err)),
  });

  const cityDeleteMutation = useMutation({
    mutationFn: (id: number) => deleteCity(id),
    onSuccess: () => {
      toast.push(t("Municipality deleted."));
      setDeleteCityTarget(null);
      void queryClient.invalidateQueries({ queryKey: ["admin", "cities"] });
      void queryClient.invalidateQueries({ queryKey: ["storefront"] });
    },
    onError: (err) => {
      setDeleteCityTarget(null);
      toast.push(errorMessage(err), "error");
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    const home = Number(homeFee);
    const relay = relayAvailable ? Number(relayFee) : null;
    const min = Number(daysMin);
    const max = Number(daysMax);
    if (!/^[0-9]{2}$/.test(code.trim())) return setError(t("Wilaya code must be two digits (e.g. 16)."));
    if (nameFr.trim().length < 2) return setError(t("French name is required."));
    if (!Number.isFinite(home) || home < 0) return setError(t("Home delivery fee must be zero or more."));
    if (relayAvailable && (relay === null || !Number.isFinite(relay) || relay < 0)) return setError(t("Enter a valid relay fee or turn relay delivery off."));
    if (!Number.isInteger(min) || !Number.isInteger(max) || min < 0 || max < min) return setError(t("Delivery days must be whole numbers with max ≥ min."));
    saveMutation.mutate({
      code: code.trim(),
      nameFr: nameFr.trim(),
      nameEn: nameEn.trim() || nameFr.trim(),
      nameAr: nameAr.trim() || nameFr.trim(),
      homeFee: home,
      relayAvailable,
      relayFee: relay,
      deliveryDaysMin: min,
      deliveryDaysMax: max,
      isActive,
      sortOrder: Number(sortOrder || 0),
    });
  }

  function addCity(e: FormEvent) {
    e.preventDefault();
    setCityError("");
    if (!wilaya) return;
    if (cityFr.trim().length < 2) return setCityError(t("Municipality name (FR) is required."));
    if (cities.some((c) => c.nameFr.toLowerCase() === cityFr.trim().toLowerCase())) return setCityError(t("This municipality already exists in this wilaya."));
    cityAddMutation.mutate();
  }

  return (
    <div className="adm-stack-lg">
      <form className="adm-form" onSubmit={submit}>
        <div className="adm-form-row three">
          <label>
            {t("Code *")}<input value={code} onChange={(e) => setCode(e.target.value)} disabled={Boolean(wilaya)} maxLength={2} dir="ltr" required />
          </label>
          <label>
            {t("Name (FR) *")}<input value={nameFr} onChange={(e) => setNameFr(e.target.value)} required />
          </label>
          <label>
            {t("Sort order")}<input type="number" step="1" value={sortOrder} onChange={(e) => setSortOrder(e.target.value)} />
          </label>
        </div>
        <div className="adm-form-row">
          <label>
            {t("Name (EN)")}<input value={nameEn} onChange={(e) => setNameEn(e.target.value)} />
          </label>
          <label>
            {t("Name (AR)")}<input value={nameAr} onChange={(e) => setNameAr(e.target.value)} dir="rtl" />
          </label>
        </div>
        <div className="adm-form-row three">
          <label>
            {t("Home fee (DA) *")}<input type="number" min="0" step="1" value={homeFee} onChange={(e) => setHomeFee(e.target.value)} required />
          </label>
          <label>
            {t("Relay fee (DA)")}<input type="number" min="0" step="1" value={relayFee} onChange={(e) => setRelayFee(e.target.value)} disabled={!relayAvailable} placeholder={relayAvailable ? t("Required") : t("Relay off")} />
          </label>
          <div className="adm-field">
            <span>{t("Availability")}</span>
            <div className="adm-check-list">
              <label>
                <input type="checkbox" checked={relayAvailable} onChange={() => setRelayAvailable((v) => !v)} /> {t("Relay office")}</label>
              <label>
                <input type="checkbox" checked={isActive} onChange={() => setIsActive((v) => !v)} /> {t("Active at checkout")}</label>
            </div>
          </div>
        </div>
        <div className="adm-form-row">
          <label>
            {t("Delivery days · min")}<input type="number" min="0" step="1" value={daysMin} onChange={(e) => setDaysMin(e.target.value)} />
          </label>
          <label>
            {t("Delivery days · max")}<input type="number" min="0" step="1" value={daysMax} onChange={(e) => setDaysMax(e.target.value)} />
          </label>
        </div>
        {error && (
          <p className="adm-form-error" role="alert">
            {error}
          </p>
        )}
        <div className="adm-form-actions">
          <button type="button" className="adm-btn ghost" onClick={onCancel} disabled={saveMutation.isPending}>
            {t("Cancel")}</button>
          <button type="submit" className="adm-btn primary" disabled={saveMutation.isPending}>
            {saveMutation.isPending ? t("Saving…") : wilaya ? t("Save delivery zone") : t("Create wilaya")}
          </button>
        </div>
      </form>

      {wilaya ? (
        <section className="adm-panel">
          <h4>{t("Municipalities (")}{cities.length})</h4>
          <form className="adm-city-add" onSubmit={addCity}>
            <input value={cityFr} onChange={(e) => setCityFr(e.target.value)} placeholder={t("Name FR *")} aria-label={t("Municipality name FR")} />
            <input value={cityEn} onChange={(e) => setCityEn(e.target.value)} placeholder={t("Name EN")} aria-label={t("Municipality name EN")} />
            <input value={cityAr} onChange={(e) => setCityAr(e.target.value)} placeholder="الاسم بالعربية" aria-label={t("Municipality name AR")} dir="rtl" />
            <button type="submit" className="adm-btn primary sm" disabled={cityAddMutation.isPending}>
              <Plus /> {t("Add")}</button>
          </form>
          {cityError && (
            <p className="adm-form-error" role="alert">
              {cityError}
            </p>
          )}
          <div className="adm-city-list">
            {cities.length === 0 ? (
              <p className="adm-muted">{t("No municipalities yet. Add at least one so customers can choose it at checkout.")}</p>
            ) : (
              cities.map((city) => (
                <div key={city.id} className="adm-city-row">
                  <b>{city.nameFr}</b>
                  <small>
                    {city.nameEn} · {city.nameAr}
                  </small>
                  <button
                    type="button"
                    className="adm-icon-btn danger"
                    aria-label={`Delete ${city.nameFr}`}
                    onClick={() => setDeleteCityTarget(city)}
                  >
                    <Trash2 />
                  </button>
                </div>
              ))
            )}
          </div>
        </section>
      ) : (
        <p className="adm-hint">{t("Create the wilaya first, then reopen it to manage its municipalities.")}</p>
      )}

      <ConfirmDialog
        open={Boolean(deleteCityTarget)}
        title={t("Delete municipality?")}
        message={t("“{name}” will be removed from checkout. Existing orders keep their saved city name.", { name: deleteCityTarget?.nameFr ?? "" })}
        confirmLabel={t("Delete municipality")}
        busy={cityDeleteMutation.isPending}
        onCancel={() => setDeleteCityTarget(null)}
        onConfirm={() => {
          if (deleteCityTarget) cityDeleteMutation.mutate(deleteCityTarget.id);
        }}
      />
    </div>
  );
}
