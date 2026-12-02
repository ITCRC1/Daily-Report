"use client";

import { useCallback, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { API_URL } from "@/lib/api";
import ExcelButton from "@/components/ExcelButton";
import { useBusinessDate } from "@/lib/useBusinessDate";
import RoomStatsTable, { RoomCategory, RoomCategoryOverall, RoomCategoryComps } from "@/components/RoomStatsTable";

type Center = {
  center: string;
  today_actual: number; today_budget: number; today_var: number; today_var_pct: number;
  mtd_actual: number; mtd_budget: number; mtd_var: number; mtd_var_pct: number;
  month_budget_total: number; amount_to_budget: number; monthly_var_pct: number;
  month_forecast_total: number; amount_to_forecast: number; monthly_fcst_var_pct: number;
};
type Otros = { cuenta: string; nombre: string | null; amount: number };
type Report = {
  business_date: string; days_loaded_mtd: number; budget_status: string;
  // Opcionales a propósito: si el frontend sube antes que el backend,
  // llegan `undefined` y los avisos de abajo NO se muestran. Con
  // `!data.today_loaded` el aviso saldría en TODOS los días contra un
  // backend viejo, que es exactamente el ruido que vienen a evitar.
  today_loaded?: boolean; mtd_rooms_sold?: number;
  centers: Center[];
  grand_total: {
    today_actual: number; today_budget: number; today_var_pct: number;
    mtd_actual: number; mtd_budget: number; mtd_var_pct: number;
    month_budget_total: number; amount_to_budget: number; monthly_var_pct: number;
    month_forecast_total: number; amount_to_forecast: number; monthly_fcst_var_pct: number;
  };
  fb_detail: { today: FbSplit; mtd: FbSplit };
  otros: Otros[];
  kpis: {
    pax: number; rooms_occupied: number; available_rooms: number; adr: number; occupancy_pct: number;
    mtd_rooms_occupied: number; mtd_pax: number; mtd_adr: number; mtd_occupancy_pct: number;
    adr_budget: number; occupancy_budget: number;
  };
  room_categories: RoomCategory[];
  room_categories_overall: RoomCategoryOverall;
  room_categories_comps: RoomCategoryComps;
  room_categories_reconciled: RoomCategoryOverall;
  room_categories_mtd: RoomCategory[];
  room_categories_mtd_overall: RoomCategoryOverall;
  room_categories_mtd_comps: RoomCategoryComps;
  room_categories_mtd_reconciled: RoomCategoryOverall;
  on_property_production: { rows: Center[]; total: Center };
};
type FbSplit = { food: number; beverage: number; misc: number };

// ---- Hoja 3 del reporte a duenos: History and Forecast --------------------
type HfRow = {
  date: string; day: number; dow: string; block: string; units: number;
  occ: number; occ_pct: number; revenue: number; rooms_revenue: number;
  adr: number; pax: number; loaded: boolean;
};
type HfTotals = { history: HfTotal; forecast: HfTotal; month: HfTotal };
type HfTotal = {
  // Sin `label`: el texto lo arma esta pantalla. El backend calcula.
  days: number; available: number; occ: number; occ_pct: number;
  revenue: number; rooms_revenue: number; adr: number; pax: number;
};
type HfReport = {
  business_date: string; month_label: string; snapshot_date: string | null;
  /** El corte más nuevo que existe, sirva o no. */
  snapshot_mas_reciente: string | null;
  /** Hay un corte posterior al usado, pero no trae estos días. */
  corte_mas_nuevo_sin_datos: boolean;
  /** Dónde cierra el mes con lo reservado, contra el Forecast y el Budget. */
  cierre: {
    sop_pct: number; sales_on_property: number; on_the_books: number;
    forecast_mes: number; budget_mes: number;
    vs_forecast: number; vs_budget: number;
  };
  otb_sin_revenue: boolean;
  columns: string[]; rows: HfRow[];
  totals: { history: HfTotal; forecast: HfTotal; month: HfTotal };
};

const money = (v: number | null | undefined) =>
  v === null || v === undefined ? "—"
    : v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Integer for pax / rooms / room-nights (no decimals)
const num = (v: number | null | undefined) =>
  v === null || v === undefined ? "—"
    : v.toLocaleString("en-US", { maximumFractionDigits: 0 });

const th = "px-3 py-2 text-left font-bold text-ink/70";
const thN = "px-3 py-2 text-right font-bold text-ink/70";
// Group headers (TODAY / MONTH TO DAY / FULL MONTH RESULT, colSpan), centered
const thC = "px-3 py-2 text-center font-bold text-ink/70";
const td = "px-3 py-1.5 text-ink/85";
const tdN = "px-3 py-1.5 text-right tabular-nums text-ink/85";
const pct = (v: number) => `${(v * 100).toFixed(2)}%`;
// Date with the month spelled out (e.g. "July 1, 2026") for the header --
// instead of the raw ISO "2026-07-01", which doesn't look professional in a printed report.
const fmtDate = (iso: string) => {
  const d = new Date(iso + "T00:00:00");
  return d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
};
const varColor = (v: number) => (v < 0 ? "!text-red-600" : v > 0 ? "!text-emerald-600" : "");
// For counts (pax/rooms) that can be negative (e.g. diffs) but have no "positive=green" semantics
const countColor = (v: number) => (v < 0 ? "!text-red-600" : "");

function Kpi({ label, value, tone, small }: { label: string; value: number | string; tone?: string; small?: boolean }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-lg border border-ink/10 bg-[#fcfcfb] p-4 text-center">
      {/* `print-kpi-value` existe sólo para la impresión: allí la regla
          general `main * { font-size: 11px }` aplastaba el número al mismo
          tamaño que su rótulo, y un KPI cuyo valor no domina al rótulo deja
          de ser un KPI. */}
      <div className={`print-kpi-value ${small ? "text-lg" : "text-2xl"} whitespace-nowrap font-bold ${tone || "text-ink"}`}>{value}</div>
      <div className="print-kpi-label text-[11px] font-bold uppercase tracking-wide text-ink/60">{label}</div>
    </div>
  );
}

const SUBTABS = [
  { id: "3", label: "3 Summary" },
  { id: "3.1", label: "3.1 Opera Daily vs History" },
  { id: "3.2", label: "3.2 Market Segment / COM" },
];

export default function RevenueDailyPage() {
  const day = useBusinessDate();
  const [tab, setTab] = useState("3");
  const [data, setData] = useState<Report | null>(null);
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState("");

  const load = useCallback(async () => {
    // Clear `data` here (not just on error) -- otherwise, while the new day
    // loads it kept showing the full report of the OLD day underneath the
    // "Loading…", with the header already showing the new date: it looked
    // like Today/MTD didn't match (§ reported by the user, in reality it
    // was two different days mixed together on screen).
    // Lee SIEMPRE el día más fresco del selector global (localStorage) -- así el
    // botón "Recalcular" jala el día correcto aunque el estado reactivo se haya
    // quedado atrás por lentitud/carrera (§ reportado por el owner: a veces se
    // veía la foto del día default con el picker en otro día).
    const d = (typeof window !== "undefined" && localStorage.getItem("dailyops.business_date")) || day;
    setLoading(true); setMsg(""); setData(null);
    try {
      const res = await fetch(`${API_URL}/revenue/${d}`, { cache: "no-store" });
      if (!res.ok) throw new Error(`API ${res.status}`);
      setData(await res.json());
    } catch {
      setData(null); setMsg(`No revenue data for ${d}. Run ingestion in Tab 1 / Tab 2.`);
    } finally { setLoading(false); }
  }, [day]);

  useEffect(() => { load(); }, [load]);

  return (
    <section id="tab3-export" className="space-y-4">
      {/* Encabezado SOLO de impresion (Ctrl+P o el boton Print).
          La jerarquia es deliberada y pedida por el owner: la FECHA es lo mas
          grande, porque es lo que identifica el reporte cuando hay doce de
          estos sobre un escritorio. El titulo va en serif y el nombre de la
          propiedad arriba, chico y espaciado -- el orden en que se lee una
          portada. El filete verde bajo el bloque lo pone `globals.css`. */}
      <div className="print-header-block hidden print:flex print:flex-col print:items-center">
        <div className="print-subtitle uppercase tracking-wide">Corcovado Wilderness Lodge</div>
        <div className="print-title font-bold">Daily Revenue Report</div>
        <div className="print-date font-extrabold tracking-tight">{fmtDate(data?.business_date ?? day)}</div>
        {data && (
          <div className="print-meta">
            {data.days_loaded_mtd} día(s) cargados en el mes · Actual vs Budget vs Variance
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-start justify-between gap-3 print:hidden">
        <div>
          <h1 className="text-xl font-semibold text-ink">Tab 3 · Daily Revenue Report</h1>
          <p className="text-xs text-ink/60">
            12 canonical centers (§5.1) · Actual vs Budget vs Variance · {fmtDate(data?.business_date ?? day)}
            {data && ` · ${data.days_loaded_mtd} day(s) loaded in MTD`}
          </p>
        </div>
        {tab === "3" && (
          <div className="flex items-center gap-2">
            <button onClick={() => load()} disabled={loading}
              title="Vuelve a jalar los datos del día seleccionado (por si tardó en actualizar)"
              className="rounded-lg bg-ink/5 px-3 py-1.5 text-xs font-medium text-ink/85 hover:bg-ink/8 hover:text-ink disabled:opacity-50">
              {loading ? "Recalculando…" : "🔄 Recalcular"}
            </button>
            {data && (
              <button onClick={() => window.print()}
                className="rounded-lg bg-ink/5 px-3 py-1.5 text-xs font-medium text-ink/85 hover:bg-ink/8 hover:text-ink">
                🖨️ Print
              </button>
            )}
            {data && (
              <ExcelButton
                target="tab3-export"
                filename={`Tab3_Daily_Revenue_${data.business_date}`}
                title="Tab 3 · Daily Revenue Report"
                subtitle={`Corcovado Wilderness Lodge · ${fmtDate(data.business_date)} · ${data.days_loaded_mtd} día(s) en el MTD`}
                label="Excel"
              />
            )}
          </div>
        )}
      </div>

      <nav className="flex flex-wrap gap-1 border-b border-ink/10 pb-2 print:hidden">
        {SUBTABS.map((s) => (
          <button key={s.id} onClick={() => setTab(s.id)}
            className={`rounded px-2.5 py-1 text-[11px] ${tab === s.id ? "bg-accent text-white" : "border border-ink/10 bg-panel text-ink/70 hover:bg-ink/5 hover:text-ink"}`}>
            {s.label}
          </button>
        ))}
      </nav>

      {tab === "3.1" && <OperaValidation day={day} />}
      {tab === "3.2" && <MarketSegment day={day} />}

      {tab === "3" && (
      <>
      {loading && <div className="text-sm text-ink/60">Loading…</div>}
      {msg && <div className="rounded border border-ink/10 bg-[#fcfcfb] p-3 text-sm text-ink/75">{msg}</div>}

      {data && (
        <>
          <div className="">
            <div className="mb-2 print-section-title text-center text-lg font-bold uppercase tracking-wide text-ink/85">Today</div>
            <div className="grid grid-cols-4 gap-3">
              <Kpi label="Total Pax" value={num(data.kpis.pax)} tone="text-sky-600" />
              <Kpi label="Rooms Occupied" value={num(data.kpis.rooms_occupied)} tone="text-emerald-600" />
              <Kpi label="ADR (Actual / Budget)" value={`$${money(data.kpis.adr)} / $${money(data.kpis.adr_budget)}`} small />
              <Kpi label="Occupancy % (Actual / Budget)"
                value={`${(data.kpis.occupancy_pct * 100).toFixed(1)}% / ${(data.kpis.occupancy_budget * 100).toFixed(1)}%`} />
            </div>
          </div>
          <div className="">
            <div className="mb-2 print-section-title text-center text-lg font-bold uppercase tracking-wide text-ink/85">Month to Day</div>
            <div className="grid grid-cols-4 gap-3">
              <Kpi label="Total Pax MTD" value={num(data.kpis.mtd_pax)} tone="text-sky-600" />
              <Kpi label="Rooms Occupied MTD" value={num(data.kpis.mtd_rooms_occupied)} tone="text-emerald-600" />
              <Kpi label="ADR MTD (Actual / Budget)" value={`$${money(data.kpis.mtd_adr)} / $${money(data.kpis.adr_budget)}`} small />
              <Kpi label="Occupancy % MTD (Actual / Budget)"
                value={`${(data.kpis.mtd_occupancy_pct * 100).toFixed(1)}% / ${(data.kpis.occupancy_budget * 100).toFixed(1)}%`} />
            </div>
          </div>

          {/* Por qué la pantalla está en cero. Sin esto, un día que nadie
              subió y un día cerrado se ven igual: $0,00 por todos lados y
              nada que explique cuál de las dos cosas es. El owner abrió el
              4 de octubre y preguntó "no hay datos, qué pasó" -- la pantalla
              tenía la respuesta y no la decía. Se IMPRIME: un reporte en cero
              sin explicación es peor en papel que en pantalla. */}
          {data.today_loaded === false && (
            <div className="rounded border-2 border-[#8a6902] bg-[#fdf6e3] px-3 py-2 text-[11px] font-bold text-[#8a6902]">
              ⚠ Este día no tiene ingesta cargada. Los ceros de TODAY no son
              actividad en cero: es que todavía no se subió nada para
              {" "}{fmtDate(data.business_date)}. Se carga en el Tab 1 · Data Input.
            </div>
          )}
          {data.today_loaded === true && data.days_loaded_mtd > 0 && data.mtd_rooms_sold === 0 && (
            <div className="rounded border border-ink/20 bg-[#fcfcfb] px-3 py-2 text-[11px] text-ink/70">
              El mes tiene {data.days_loaded_mtd} día(s) cargados y cero noches
              vendidas: el hotel no operó en este período. Los ceros son el dato,
              no un faltante.
            </div>
          )}

          <div className="print:hidden rounded border border-ink/10 bg-[#fcfcfb] px-3 py-2 text-[11px] text-ink/70">
            Budget: {data.budget_status}
          </div>

          <table className="w-full rounded-lg border border-ink/10 text-xs">
            <thead className="bg-[#fcfcfb]">
              <tr>
                <th className={th} rowSpan={2}>Revenue Center</th>
                <th className={`${thC} border-l-2 border-ink/25`} colSpan={4}>TODAY</th>
                <th className={`${thC} border-l-2 border-ink/25`} colSpan={4}>MONTH TO DAY</th>
                <th className={`${thC} border-l-2 border-ink/25`} colSpan={6}>FULL MONTH RESULT</th>
              </tr>
              <tr>
                <th className={`${thN} border-l-2 border-ink/25`}>Actual</th>
                <th className={thN}>Budget</th>
                <th className={thN}>Var $</th>
                <th className={thN}>Var %</th>
                <th className={`${thN} border-l-2 border-ink/25`}>Actual</th>
                <th className={thN}>Budget</th>
                <th className={thN}>Var $</th>
                <th className={thN}>Var %</th>
                <th className={`${thN} border-l-2 border-ink/25`}>Monthly Budget</th>
                <th className={thN}>Amount to Budget</th>
                <th className={thN}>Var %</th>
                <th className={`${thN} border-l-2 border-ink/25`}>Monthly Forecast</th>
                <th className={thN}>Amount to Forecast</th>
                <th className={thN}>Var %</th>
              </tr>
            </thead>
            <tbody>
              {data.centers.map((c) => (
                <tr key={c.center} className="border-t border-ink/8">
                  <td className={td}>{c.center}</td>
                  <td className={`${tdN} border-l-2 border-ink/25`}>${money(c.today_actual)}</td>
                  <td className={`${tdN} text-ink/60`}>${money(c.today_budget)}</td>
                  <td className={`${tdN} ${varColor(c.today_var)}`}>${money(c.today_var)}</td>
                  <td className={`${tdN} ${varColor(c.today_var_pct)}`}>{pct(c.today_var_pct)}</td>
                  <td className={`${tdN} border-l-2 border-ink/25`}>${money(c.mtd_actual)}</td>
                  <td className={`${tdN} text-ink/60`}>${money(c.mtd_budget)}</td>
                  <td className={`${tdN} ${varColor(c.mtd_var)}`}>${money(c.mtd_var)}</td>
                  <td className={`${tdN} ${varColor(c.mtd_var_pct)}`}>{pct(c.mtd_var_pct)}</td>
                  <td className={`${tdN} border-l-2 border-ink/25 text-ink/60`}>${money(c.month_budget_total)}</td>
                  <td className={`${tdN} ${varColor(c.amount_to_budget)}`}>${money(c.amount_to_budget)}</td>
                  <td className={`${tdN} ${varColor(c.monthly_var_pct)}`}>{pct(c.monthly_var_pct)}</td>
                  <td className={`${tdN} border-l-2 border-ink/25 text-ink/60`}>${money(c.month_forecast_total)}</td>
                  <td className={`${tdN} ${varColor(c.amount_to_forecast)}`}>${money(c.amount_to_forecast)}</td>
                  <td className={`${tdN} ${varColor(c.monthly_fcst_var_pct)}`}>{pct(c.monthly_fcst_var_pct)}</td>
                </tr>
              ))}
              <tr className="border-t-2 border-ink/15 bg-[#fcfcfb] font-bold">
                <td className={td}>GRAND TOTAL</td>
                <td className={`${tdN} border-l-2 border-ink/25 text-emerald-600`}>${money(data.grand_total.today_actual)}</td>
                <td className={`${tdN} text-ink/60`}>${money(data.grand_total.today_budget)}</td>
                <td className={`${tdN} ${varColor(data.grand_total.today_actual - data.grand_total.today_budget)}`}>${money(data.grand_total.today_actual - data.grand_total.today_budget)}</td>
                <td className={`${tdN} ${varColor(data.grand_total.today_var_pct)}`}>{pct(data.grand_total.today_var_pct)}</td>
                <td className={`${tdN} border-l-2 border-ink/25 text-emerald-600`}>${money(data.grand_total.mtd_actual)}</td>
                <td className={`${tdN} text-ink/60`}>${money(data.grand_total.mtd_budget)}</td>
                <td className={`${tdN} ${varColor(data.grand_total.mtd_actual - data.grand_total.mtd_budget)}`}>${money(data.grand_total.mtd_actual - data.grand_total.mtd_budget)}</td>
                <td className={`${tdN} ${varColor(data.grand_total.mtd_var_pct)}`}>{pct(data.grand_total.mtd_var_pct)}</td>
                <td className={`${tdN} border-l-2 border-ink/25 text-ink/60`}>${money(data.grand_total.month_budget_total)}</td>
                <td className={`${tdN} ${varColor(data.grand_total.amount_to_budget)}`}>${money(data.grand_total.amount_to_budget)}</td>
                <td className={`${tdN} ${varColor(data.grand_total.monthly_var_pct)}`}>{pct(data.grand_total.monthly_var_pct)}</td>
                <td className={`${tdN} border-l-2 border-ink/25 text-ink/60`}>${money(data.grand_total.month_forecast_total)}</td>
                <td className={`${tdN} ${varColor(data.grand_total.amount_to_forecast)}`}>${money(data.grand_total.amount_to_forecast)}</td>
                <td className={`${tdN} ${varColor(data.grand_total.monthly_fcst_var_pct)}`}>{pct(data.grand_total.monthly_fcst_var_pct)}</td>
              </tr>
            </tbody>
          </table>

          <div className="print-page-break">
            <div className="print-table-title mb-1 text-[11px] font-bold uppercase tracking-wide text-ink/60">On-Property Production (Detail Visibility)</div>
            <table className="w-full rounded-lg border border-ink/10 text-xs">
              <thead className="bg-[#fcfcfb]">
                <tr>
                  <th className={th} rowSpan={2}>Revenue Center</th>
                  <th className={`${thC} border-l-2 border-ink/25`} colSpan={4}>TODAY</th>
                  <th className={`${thC} border-l-2 border-ink/25`} colSpan={4}>MONTH TO DAY</th>
                  <th className={`${thC} border-l-2 border-ink/25`} colSpan={3}>FULL MONTH RESULT</th>
                </tr>
                <tr>
                  <th className={`${thN} border-l-2 border-ink/25`}>Actual</th>
                  <th className={thN}>Budget</th>
                  <th className={thN}>Var $</th>
                  <th className={thN}>Var %</th>
                  <th className={`${thN} border-l-2 border-ink/25`}>Actual</th>
                  <th className={thN}>Budget</th>
                  <th className={thN}>Var $</th>
                  <th className={thN}>Var %</th>
                  <th className={`${thN} border-l-2 border-ink/25`}>Monthly Budget</th>
                  <th className={thN}>Amount to Budget</th>
                  <th className={thN}>Var %</th>
                </tr>
              </thead>
              <tbody>
                {data.on_property_production.rows.map((c) => (
                  <tr key={c.center} className="border-t border-ink/8">
                    <td className={td}>{c.center}</td>
                    <td className={`${tdN} border-l-2 border-ink/25`}>${money(c.today_actual)}</td>
                    <td className={`${tdN} text-ink/60`}>${money(c.today_budget)}</td>
                    <td className={`${tdN} ${varColor(c.today_var)}`}>${money(c.today_var)}</td>
                    <td className={`${tdN} ${varColor(c.today_var_pct)}`}>{pct(c.today_var_pct)}</td>
                    <td className={`${tdN} border-l-2 border-ink/25`}>${money(c.mtd_actual)}</td>
                    <td className={`${tdN} text-ink/60`}>${money(c.mtd_budget)}</td>
                    <td className={`${tdN} ${varColor(c.mtd_var)}`}>${money(c.mtd_var)}</td>
                    <td className={`${tdN} ${varColor(c.mtd_var_pct)}`}>{pct(c.mtd_var_pct)}</td>
                    <td className={`${tdN} border-l-2 border-ink/25 text-ink/60`}>${money(c.month_budget_total)}</td>
                    <td className={`${tdN} ${varColor(c.amount_to_budget)}`}>${money(c.amount_to_budget)}</td>
                    <td className={`${tdN} ${varColor(c.monthly_var_pct)}`}>{pct(c.monthly_var_pct)}</td>
                  </tr>
                ))}
                <tr className="border-t-2 border-ink/15 bg-[#fcfcfb] font-bold">
                  <td className={td}>{data.on_property_production.total.center}</td>
                  <td className={`${tdN} border-l-2 border-ink/25 text-emerald-600`}>${money(data.on_property_production.total.today_actual)}</td>
                  <td className={`${tdN} text-ink/60`}>${money(data.on_property_production.total.today_budget)}</td>
                  <td className={`${tdN} ${varColor(data.on_property_production.total.today_var)}`}>${money(data.on_property_production.total.today_var)}</td>
                  <td className={`${tdN} ${varColor(data.on_property_production.total.today_var_pct)}`}>{pct(data.on_property_production.total.today_var_pct)}</td>
                  <td className={`${tdN} border-l-2 border-ink/25 text-emerald-600`}>${money(data.on_property_production.total.mtd_actual)}</td>
                  <td className={`${tdN} text-ink/60`}>${money(data.on_property_production.total.mtd_budget)}</td>
                  <td className={`${tdN} ${varColor(data.on_property_production.total.mtd_var)}`}>${money(data.on_property_production.total.mtd_var)}</td>
                  <td className={`${tdN} ${varColor(data.on_property_production.total.mtd_var_pct)}`}>{pct(data.on_property_production.total.mtd_var_pct)}</td>
                  <td className={`${tdN} border-l-2 border-ink/25 text-ink/60`}>${money(data.on_property_production.total.month_budget_total)}</td>
                  <td className={`${tdN} ${varColor(data.on_property_production.total.amount_to_budget)}`}>${money(data.on_property_production.total.amount_to_budget)}</td>
                  <td className={`${tdN} ${varColor(data.on_property_production.total.monthly_var_pct)}`}>{pct(data.on_property_production.total.monthly_var_pct)}</td>
                </tr>
              </tbody>
            </table>
          </div>

          <div className="">
            <div className="print-table-title mb-1 text-[11px] font-bold uppercase tracking-wide text-ink/60">Room Statistics by Category (§5.2, ADR/Occ — revenue rooms only)</div>
            <RoomStatsTable rows={data.room_categories} overall={data.room_categories_overall}
              comps={data.room_categories_comps} reconciled={data.room_categories_reconciled} />
          </div>

          <div className="">
            <div className="print-table-title mb-1 text-[11px] font-bold uppercase tracking-wide text-ink/60">
              Months to Day Stats — by Room Type (§5.2, month-to-date accumulation)
            </div>
            <RoomStatsTable rows={data.room_categories_mtd} overall={data.room_categories_mtd_overall}
              comps={data.room_categories_mtd_comps} reconciled={data.room_categories_mtd_reconciled} />
            <p className="mt-1 text-[11px] text-ink/60 print:hidden">
              No budget by room type (not needed — rate is controlled via the general
              ADR above, Integrity Room Revenue ÷ Room Statistics). "Codes" (FVR/OVR)
              are in Tab 3.1. This table comes from the real ingestion of Opera's
              `statroomtype` XML (Tab 1/2) — if a day doesn&apos;t have that XML ingested, it won&apos;t show up here (never fabricated).
            </p>
          </div>

          <HistoryForecast day={data.business_date} />

          {data.otros.length > 0 && (
            <div>
              <div className="mb-1 text-[11px] uppercase tracking-wide text-amber-600">⚠ Accounts outside the canonical map (Other)</div>
              <table className="w-full rounded-lg border border-amber-500/30 text-xs">
                <thead className="bg-[#fcfcfb]"><tr>
                  <th className={th}>Account</th><th className={th}>Name</th><th className={thN}>Amount</th>
                </tr></thead>
                <tbody>
                  {data.otros.map((o, i) => (
                    <tr key={i} className="border-t border-ink/8">
                      <td className="px-3 py-1.5 font-mono text-ink/85">{o.cuenta}</td>
                      <td className={td}>{o.nombre}</td>
                      <td className={`${tdN} ${o.amount < 0 ? "text-red-600" : "text-amber-600"}`}>${money(o.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      </>
      )}
    </section>
  );
}

type OperaValRow = {
  category: string; rn_daily: number; rn_history: number; rn_diff: number;
  pax_daily: number; pax_history: number; pax_diff: number;
  revenue_daily: number; revenue_history: number; revenue_diff: number;
};
type OperaValReport = {
  business_date: string; rows: OperaValRow[];
  totals: { rn_daily: number; rn_history: number; pax_daily: number; pax_history: number };
  revenue: { daily_total: number; history_total: number; diff: number };
  comps?: { rn_daily: number; rn_history: number; pax_daily: number; pax_history: number };
  reconciled?: { rn_daily: number; rn_history: number; pax_daily: number; pax_history: number };
  room_class_mapping: Record<string, string>;
};

// Hoja 3 del reporte a duenos -- History and Forecast del mes.
//
// Owner, 2026-11-06, sobre maqueta en mano: seis columnas (Date, Total Occ,
// Occ.%, Total Revenue, ADR Rooms Only, PAX), SIN "Arr. Rooms". El corte es el
// dia del Daily: hasta ahi History (datos reales de la app), desde el
// siguiente Forecast (history_forecast de Opera).
//
// ⚠️ Va en DOS QUINCENAS lado a lado, no en una lista corrida. Medido sobre el
// impreso: una lista de 30 dias ocupa el 97% de una hoja y empuja una segunda
// al 16%; partida en dos usa el ancho de oficio apaisado que ya se paga (1298px
// contra ~650 que usan seis columnas) y baja el alto a la mitad -> 72%.
//
// ⚠️ Los anchos salen del rotulo MAS LARGO de cada columna, no en partes
// iguales: con 13% parejo "Total Revenue" se imprimia como "Total Reven",
// recortado y sin aviso.
const HF_W = ["23%", "13%", "13%", "20%", "21%", "10%"];

/** Una fila de subtotal dentro de la tabla diaria.
 *
 *  ⚠️ Lleva los totales del BLOQUE ENTERO, no los de esta mitad. El mes se
 *  parte en dos columnas para que entre en la hoja, pero «HISTORY» es un
 *  bloque solo: un subtotal de media columna no significa nada y se sumaria
 *  mal si alguien lo copia. */
function HfSubtotal({ label, t, grande }: {
  label: string; t: HfTotal; grande?: boolean;
}) {
  // Owner, 2026-12-02: «solo pon color a esas lineas». El filete se queda
  // como estaba -- 2px arriba, nada mas -- y lo que distingue al subtotal es
  // el relleno. El verde del GRAND TOTAL es el de la banda un tono mas
  // cerrado: es el renglon donde el ojo tiene que aterrizar.
  const st: React.CSSProperties = {
    padding: "4px 10px", fontSize: 11.5, fontWeight: 700,
    borderTop: "2px solid #0b0f0d",
    background: grande ? "#b9d4c6" : "#dcebe3",
  };
  const stN: React.CSSProperties = {
    ...st, textAlign: "right", fontFamily: "var(--font-mono)", whiteSpace: "nowrap",
  };
  // ⚠️ La clase NO es decorativa: en impresion hay tres reglas con
  // `!important` sobre `tbody td` (la cebra, la fila de TOTAL generica y el
  // rotulo de la primera columna) y `!important` le gana al estilo en linea.
  // Sin un gancho propio el relleno se ve en pantalla y DESAPARECE en papel,
  // que es justo donde el owner lo pidio. Lo repone globals.css.
  return (
    <tr className={grande ? "hf-grandtotal" : "hf-subtotal"}>
      <td style={st}>{label}</td>
      <td style={stN}>{num(t.occ)}</td>
      <td style={stN}>{(t.occ_pct * 100).toFixed(1)}%</td>
      <td style={{ ...stN, color: t.revenue < 0 ? ROJO : undefined }}>
        {contable(t.revenue)}
      </td>
      <td style={{ ...stN, color: t.adr < 0 ? ROJO : undefined }}>
        {contable(t.adr)}
      </td>
      <td style={stN}>{num(t.pax)}</td>
    </tr>
  );
}

function HfHalf({ rows, desde, totals, finHistory, finForecast, mesLabel }: {
  rows: HfRow[]; desde: number; totals: HfTotals;
  finHistory: number; finForecast: number; mesLabel: string;
}) {
  const out: ReactNode[] = [];
  let bloque = "";
  rows.forEach((r, k) => {
    const i = desde + k;   // indice GLOBAL, para saber si el bloque cierra aqui
    if (r.block !== bloque) {
      out.push(
        <tr key={`band-${r.date}`} className="hf-band">
          <td className="px-3 py-1 text-left text-[11px] font-bold uppercase tracking-wide text-ink/85" colSpan={6}>
            {r.block}
          </td>
        </tr>
      );
      bloque = r.block;
    }
    out.push(
      <tr key={r.date} className={`border-t border-ink/8 ${r.loaded ? "" : "!text-[#8a6902]"}`}>
        <td className={td}>
          {String(r.day).padStart(2, "0")} {r.dow}
          {!r.loaded && <span className="ml-1 text-[10px] font-bold">not loaded</span>}
        </td>
        <td className={tdN}>{num(r.occ)}</td>
        <td className={tdN}>{(r.occ_pct * 100).toFixed(1)}%</td>
        {/* Un revenue o una tarifa en NEGATIVO es un ajuste o una reversa del
            dia -- existe y hay que verlo. Mismo tratamiento que las dos
            varianzas del cierre: rojo y entre parentesis, que es como lo
            escribe la contabilidad. */}
        <td className={`${tdN} ${rojoSiNeg(r.revenue)}`}>{contable(r.revenue)}</td>
        <td className={`${tdN} ${rojoSiNeg(r.adr)}`}>{contable(r.adr)}</td>
        <td className={tdN}>{num(r.pax)}</td>
      </tr>
    );
    // El subtotal va donde el bloque TERMINA, caiga en la columna que caiga.
    if (i === finHistory) {
      out.push(<HfSubtotal key="st-h" label="Total History" t={totals.history} />);
    }
    if (i === finForecast) {
      out.push(<HfSubtotal key="st-f" label="Total Forecast" t={totals.forecast} />);
      out.push(<HfSubtotal key="st-m" label={`GRAND TOTAL ${mesLabel.toUpperCase()}`}
                           t={totals.month} grande />);
    }
  });
  return (
    <table className="w-full rounded-lg border border-ink/10 text-xs">
      <colgroup>{HF_W.map((w, i) => <col key={i} style={{ width: w }} />)}</colgroup>
      <thead className="bg-[#fcfcfb]">
        <tr>
          <th className={th}>Date</th>
          <th className={thN}>Total Occ</th>
          <th className={thN}>Occ.%</th>
          <th className={thN}>Total Revenue</th>
          <th className={thN}>ADR Rooms Only</th>
          <th className={thN}>PAX</th>
        </tr>
      </thead>
      <tbody>{out}</tbody>
    </table>
  );
}

/** Una línea del cierre del mes.
 *
 *  `fuerte` = el total que el dueño busca; `signo` = una diferencia, que se
 *  pinta según esté arriba o abajo de la referencia; `sutil` = el componente
 *  que explica, no el resultado.
 *
 *  ⚠️ Color Y marca de tinta juntos: Chrome imprime sin gráficos de fondo por
 *  defecto, y un número que sólo se distingue por su lavado sale igual que
 *  los demás en el PDF que se manda. */
/** Negativo ENTRE PARENTESIS, como lo escribe la contabilidad.
 *
 *  `$-93,568.63` se lee como un error de tipeo: el guion queda pegado al
 *  simbolo y a primera vista no se distingue de un `$93,568.63` mal copiado.
 *  En una varianza, ademas, el signo es la mitad del mensaje, asi que la
 *  favorable lleva `+` explicito. */
/** El rojo del reporte (ver la paleta de impresion en globals.css). */
const ROJO = "#cd3045";
/** La clase, para donde se pinta con Tailwind. */
const rojoSiNeg = (v: number) => (v < 0 ? "!text-[#cd3045]" : "");

function contable(v: number, conSigno?: boolean): string {
  if (v < 0) return `($${money(Math.abs(v))})`;
  return conSigno ? `+$${money(v)}` : `$${money(v)}`;
}

function HfCierreRow({ label, v, fuerte, signo, sutil, sangria }: {
  label: string; v: number; fuerte?: boolean; signo?: boolean; sutil?: boolean;
  sangria?: boolean;
}) {
  const bajo = signo && v < 0;
  return (
    <tr>
      <td style={{
        padding: "4px 10px", paddingLeft: sangria ? 26 : 10, fontSize: 11.5,
        fontWeight: fuerte || signo ? 700 : 400,
        color: sutil ? "var(--text-secondary)" : undefined,
        borderTop: fuerte || signo ? "2px solid #0b0f0d" : "1px solid #dfe4e0",
        background: fuerte ? "#dcebe3" : signo ? "#f4f6f4" : undefined,
      }}>{label}</td>
      <td style={{
        padding: "4px 10px", fontSize: 11.5, textAlign: "right",
        fontFamily: "var(--font-mono)", whiteSpace: "nowrap",
        fontWeight: fuerte || signo ? 700 : 400,
        color: sutil ? "var(--text-secondary)" : bajo ? "#cd3045"
               : signo ? "#2a7c5a" : undefined,
        borderTop: fuerte || signo ? "2px solid #0b0f0d" : "1px solid #dfe4e0",
        background: fuerte ? "#dcebe3" : signo ? "#f4f6f4" : undefined,
      }}>{contable(v, signo)}</td>
    </tr>
  );
}

function HfTotalRow({ t, label }: { t: HfTotal; label: string }) {
  return (
    <tr className="border-t border-ink/8 font-bold">
      <td className={td}>{label}</td>
      <td className={tdN}>{num(t.occ)}</td>
      <td className={tdN}>{(t.occ_pct * 100).toFixed(1)}%</td>
      <td className={tdN}>${money(t.revenue)}</td>
      <td className={tdN}>${money(t.adr)}</td>
      <td className={tdN}>{num(t.pax)}</td>
    </tr>
  );
}

function HistoryForecast({ day }: { day: string }) {
  const [data, setData] = useState<HfReport | null>(null);
  const [msg, setMsg] = useState("");

  const load = useCallback(async () => {
    setMsg("");
    try {
      const res = await fetch(`${API_URL}/revenue/history-forecast/${day}`, { cache: "no-store" });
      if (!res.ok) throw new Error(`API ${res.status}`);
      setData(await res.json());
    } catch {
      // Falla sola: el resto del reporte no se cae porque esta hoja no cargue.
      setData(null); setMsg(`No se pudo armar History and Forecast para ${day}.`);
    }
  }, [day]);

  useEffect(() => { load(); }, [load]);

  if (msg) return <div className="text-[11px] text-amber-600 print:hidden">{msg}</div>;
  if (!data) return null;

  const mitad = Math.ceil(data.rows.length / 2);
  // ⚠️ "Cerrado" y "cargado" no son lo mismo. Un dia del History que todavia
  // no se subio aporta CERO al total, y el rotulo "1 closed day" lo presenta
  // como un dia cerrado y completo: el mes sale corto y la linea que deberia
  // avisarlo dice lo contrario.
  const sinCargar = data.rows.filter(
    (r) => r.block === "History" && !r.loaded).length;
  // Donde termina cada bloque, en indices GLOBALES: el corte entre las dos
  // columnas no tiene por que coincidir con el corte entre History y Forecast.
  const finHistory = data.rows.map((r) => r.block).lastIndexOf("History");
  const finForecast = data.rows.map((r) => r.block).lastIndexOf("Forecast");
  // El RANGO del bloque Forecast, para decirlo en el renglon del porcentaje:
  // la base son esos dias y no todo el mes, y sin el rango hay que deducirlo
  // contando filas (owner, 2026-12-01: «que ponga aca en bracket (18-30 Nov)
  // para que se tenga claro de sale»).
  const diasFcst = data.rows.filter((r) => r.block === "Forecast");
  const rangoFcst = diasFcst.length
    ? `${diasFcst[0].day}\u2013${diasFcst[diasFcst.length - 1].day} `
      + new Date(diasFcst[0].date + "T12:00:00").toLocaleString("en-US", { month: "short" })
      // Es el UNICO renglon del bloque que no sale del Daily: el room revenue
      // de los dias que faltan viene del history_forecast de Opera, y quien lee
      // el reporte afuera no tiene como saberlo. Owner 2026-12-02, y con esa
      // palabra en ingles, como todo el resto de la hoja.
      + " · Source Opera Cloud"
    : "";
  return (
    <div className="print-page-break">
      <div className="mb-2 print-section-title text-center text-lg font-bold uppercase tracking-wide text-ink/85">
        Month to Day Summary versus Forecast and Budget · {data.month_label}
      </div>
      {/* Se IMPRIME, igual que el otro aviso. Un corte posterior que no trae
          estos días significa que el archivo del último día no servía --
          exportado con el rango de otro año, casi siempre. La hoja usa el
          anterior y lo dice; callarlo sería volver al defecto de noviembre,
          cuando tres pantallas mostraron $0,00 sin que nada lo señalara. */}
      {data.corte_mas_nuevo_sin_datos && (
        <div className="mt-2 border-2 border-[#8a6902] bg-[#fdf6e3] px-3 py-1.5 text-[11px] font-bold text-[#8a6902]">
          ⚠ Using the OTB snapshot of {data.snapshot_date}, not the latest one
          ({data.snapshot_mas_reciente}): that day&apos;s history_forecast has no
          data for {data.month_label}, most likely exported from Opera with another
          year&apos;s date range. Re-upload it in Tab 1 to refresh the Forecast.
        </div>
      )}
      {data.otb_sin_revenue && (
        // Se IMPRIME a proposito (sin print:hidden): en papel es donde el total
        // corto enganya, porque la hoja cuadra consigo misma. Lleva borde
        // ademas del fondo, como toda marca del reporte -- Chrome puede estar
        // configurado para no imprimir fondos.
        <div className="mt-2 border-2 border-[#8a6902] bg-[#fdf6e3] px-3 py-1.5 text-[11px] font-bold text-[#8a6902]">
          ⚠ The loaded OTB has the nights but not the revenue: this snapshot was
          uploaded before the daily OTB stored revenue, PAX and rate. The Forecast
          block and the month TOTAL are short — re-upload the history_forecast for
          {data.month_label} in Tab 1.
        </div>
      )}
      <table className="mt-2 w-full rounded-lg border border-ink/10 text-xs">
        <colgroup>
          <col style={{ width: "28%" }} />
          {[0, 1, 2, 3, 4].map((i) => <col key={i} style={{ width: "14.4%" }} />)}
        </colgroup>
        <thead className="bg-[#fcfcfb]">
          <tr>
            <th className={th}>Summary</th>
            <th className={thN}>Total Occ</th>
            <th className={thN}>Occ.%</th>
            <th className={thN}>Total Revenue</th>
            <th className={thN}>ADR Rooms Only</th>
            <th className={thN}>PAX</th>
          </tr>
        </thead>
        <tbody>
          <HfTotalRow t={data.totals.history}
            label={`History — ${data.totals.history.days} closed day${data.totals.history.days === 1 ? "" : "s"}`
                   + (sinCargar ? ` (${sinCargar} not loaded yet)` : "")} />
          <HfTotalRow t={data.totals.forecast}
            label={`Forecast — ${data.totals.forecast.days} remaining day${data.totals.forecast.days === 1 ? "" : "s"}`} />
          <HfTotalRow t={data.totals.month} label={`TOTAL ${data.month_label.toUpperCase()}`} />
        </tbody>
      </table>
      {/* Dónde cierra el mes. Owner, 2026-12-01: «on the books menos forecast
          y on the books menos budget, para ver qué tan bajo estoy».

          Las dos restas van en el MISMO sentido -- on the books menos la
          referencia -- para que el signo signifique siempre lo mismo. */}
      <table className="hf-cierre mx-auto mt-2 w-[70%] text-xs">
        <tbody>
          {/* Las dos REFERENCIAS primero, despues el armado del resultado, y
              recien al final las comparaciones. El ojo compara mejor cuando
              sabe contra que antes de ver el numero. */}
          <HfCierreRow label="Total forecast for the month" v={data.cierre.forecast_mes} />
          <HfCierreRow label="Total budget for the month" v={data.cierre.budget_mes} />
          {/* La BASE del porcentaje, dicha: sin ella hay que deducirla para
              comprobar el renglon, y un numero que no se puede comprobar se
              cree o no se cree, pero no se verifica. */}
          <HfCierreRow
            label={`On property sales — ${(data.cierre.sop_pct * 100).toFixed(1)}% of $${money(data.totals.forecast.rooms_revenue)} room revenue forecast`
                   + (rangoFcst ? ` (${rangoFcst})` : "")}
            v={data.cierre.sales_on_property} sutil />
          <HfCierreRow label="Total on the books for the month"
                       v={data.cierre.on_the_books} fuerte />
          <HfCierreRow label="On the books vs forecast" v={data.cierre.vs_forecast} signo sangria />
          <HfCierreRow label="On the books vs budget" v={data.cierre.vs_budget} signo sangria />
        </tbody>
      </table>

      <div className="hf-titulo-detalle mt-4 mb-2 print-section-title text-center text-xl font-bold uppercase tracking-wide text-ink/85">
        Confirmed Reservations by Day · {data.month_label}
      </div>

      {/* El detalle va DEBAJO del resumen. Owner, 2026-12-01: *«necesito que
          el dueño vea primero el summary y después la tabla de History and
          Forecast»*. Quien abre el reporte quiere el total del mes y el corte
          entre lo cerrado y lo que falta; los treinta días son el respaldo de
          esa conclusión, no el camino hacia ella.

          Los dos avisos van ARRIBA del resumen por el mismo motivo: explican
          por qué un total puede salir corto, y debajo del detalle no los lee
          nadie. */}
      <div className="mt-2 grid grid-cols-2 gap-3">
        <HfHalf rows={data.rows.slice(0, mitad)} desde={0} totals={data.totals}
                finHistory={finHistory} finForecast={finForecast} mesLabel={data.month_label} />
        <HfHalf rows={data.rows.slice(mitad)} desde={mitad} totals={data.totals}
                finHistory={finHistory} finForecast={finForecast} mesLabel={data.month_label} />
      </div>
      <p className="mt-1 text-[11px] text-ink/60">
        HISTORY: all from the Daily — Total Revenue from the grand total, ADR Rooms Only
        from Room Statistics, Occ and PAX from the day&apos;s KPIs. FORECAST: Opera&apos;s
        history_forecast
        {data.snapshot_date ? ` (snapshot ${data.snapshot_date})` : " — no OTB loaded, the days ahead show zero"},
        with the ADR from the Only Rooms file. Occ.% over the rooms in service each day.
      </p>
    </div>
  );
}

function OperaValidation({ day }: { day: string }) {
  const [data, setData] = useState<OperaValReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState("");

  const load = useCallback(async () => {
    setLoading(true); setMsg("");
    try {
      const res = await fetch(`${API_URL}/revenue/opera-validation/${day}`, { cache: "no-store" });
      if (!res.ok) throw new Error(`API ${res.status}`);
      setData(await res.json());
    } catch {
      setData(null); setMsg(`No occupancy/room-stats data for ${day}.`);
    } finally { setLoading(false); }
  }, [day]);

  useEffect(() => { load(); }, [load]);

  const diffColor = (v: number) => (v === 0 ? "!text-emerald-600" : "!text-red-600");

  return (
    <div className="space-y-3">
      <p className="text-xs text-ink/60">
        Opera Daily (XML STATISTICS, official) vs Opera History (XML statroomtype, for confirmation) —
        cross-check by room type, {day}. Comps &amp; in-house (COM/INHOUSE) excluded; reconciliation line
        below ties back to the full statistics.
      </p>
      {loading && <div className="text-sm text-ink/60">Loading…</div>}
      {msg && <div className="rounded border border-ink/10 bg-[#fcfcfb] p-3 text-sm text-ink/75">{msg}</div>}
      {data && (
        <>
          <table className="w-full rounded-lg border border-ink/10 text-xs">
            <thead className="bg-[#fcfcfb]"><tr>
              <th className={th}>Category</th>
              <th className={`${thN} border-l border-ink/10`}>RN Daily</th>
              <th className={thN}>RN History</th>
              <th className={thN}>Diff RN</th>
              <th className={`${thN} border-l border-ink/10`}>Pax Daily</th>
              <th className={thN}>Pax History</th>
              <th className={thN}>Diff Pax</th>
              <th className={`${thN} border-l border-ink/10`}>Revenue Daily (Integrity)</th>
              <th className={thN}>Revenue History (statroomtype)</th>
              <th className={thN}>Diff Revenue</th>
            </tr></thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.category} className="border-t border-ink/8">
                  <td className={td}>{r.category}</td>
                  <td className={`${tdN} border-l border-ink/10`}>{num(r.rn_daily)}</td>
                  <td className={tdN}>{num(r.rn_history)}</td>
                  <td className={`${tdN} ${diffColor(r.rn_diff)}`}>{num(r.rn_diff)}</td>
                  <td className={`${tdN} border-l border-ink/10`}>{num(r.pax_daily)}</td>
                  <td className={tdN}>{num(r.pax_history)}</td>
                  <td className={`${tdN} ${diffColor(r.pax_diff)}`}>{num(r.pax_diff)}</td>
                  <td className={`${tdN} border-l border-ink/10`}>${money(r.revenue_daily)}</td>
                  <td className={tdN}>${money(r.revenue_history)}</td>
                  <td className={`${tdN} ${diffColor(r.revenue_diff)}`}>${money(r.revenue_diff)}</td>
                </tr>
              ))}
              <tr className="border-t-2 border-ink/15 bg-[#fcfcfb] font-bold">
                <td className={td}>{data.comps && data.comps.rn_daily + data.comps.rn_history > 0 ? "TOTAL (revenue rooms)" : "TOTAL"}</td>
                <td className={`${tdN} border-l border-ink/10`}>{num(data.totals.rn_daily)}</td>
                <td className={tdN}>{num(data.totals.rn_history)}</td>
                <td className={`${tdN} ${diffColor(data.totals.rn_daily - data.totals.rn_history)}`}>
                  {num(data.totals.rn_daily - data.totals.rn_history)}
                </td>
                <td className={`${tdN} border-l border-ink/10`}>{num(data.totals.pax_daily)}</td>
                <td className={tdN}>{num(data.totals.pax_history)}</td>
                <td className={`${tdN} ${diffColor(data.totals.pax_daily - data.totals.pax_history)}`}>
                  {num(data.totals.pax_daily - data.totals.pax_history)}
                </td>
                <td className={`${tdN} border-l border-ink/10`}>${money(data.revenue.daily_total)}</td>
                <td className={tdN}>${money(data.revenue.history_total)}</td>
                <td className={`${tdN} ${diffColor(data.revenue.diff)}`}>${money(data.revenue.diff)}</td>
              </tr>
              {data.comps && data.comps.rn_daily + data.comps.rn_history > 0 && (
                <tr className="border-t border-ink/10 bg-[#fbf3e6] italic text-amber-700/80">
                  <td className={td}>Comps &amp; In-House <span className="not-italic text-[10px] text-amber-700/50">(excl. from cross-check)</span></td>
                  <td className={`${tdN} border-l border-ink/10`}>{num(data.comps.rn_daily)}</td>
                  <td className={tdN}>{num(data.comps.rn_history)}</td>
                  <td className={tdN}>—</td>
                  <td className={`${tdN} border-l border-ink/10`}>{num(data.comps.pax_daily)}</td>
                  <td className={tdN}>{num(data.comps.pax_history)}</td>
                  <td className={tdN}>—</td>
                  <td className={`${tdN} border-l border-ink/10`}>$0.00</td>
                  <td className={tdN}>$0.00</td>
                  <td className={tdN}>—</td>
                </tr>
              )}
              {data.reconciled && data.comps && data.comps.rn_daily + data.comps.rn_history > 0 && (
                <tr className="border-t border-ink/15 bg-[#e8f0fb] font-bold text-ink/90">
                  <td className={td}>GRAND TOTAL (incl. comps)</td>
                  <td className={`${tdN} border-l border-ink/10`}>{num(data.reconciled.rn_daily)}</td>
                  <td className={tdN}>{num(data.reconciled.rn_history)}</td>
                  <td className={`${tdN} ${diffColor(data.reconciled.rn_daily - data.reconciled.rn_history)}`}>
                    {num(data.reconciled.rn_daily - data.reconciled.rn_history)}
                  </td>
                  <td className={`${tdN} border-l border-ink/10`}>{num(data.reconciled.pax_daily)}</td>
                  <td className={tdN}>{num(data.reconciled.pax_history)}</td>
                  <td className={`${tdN} ${diffColor(data.reconciled.pax_daily - data.reconciled.pax_history)}`}>
                    {num(data.reconciled.pax_daily - data.reconciled.pax_history)}
                  </td>
                  <td className={`${tdN} border-l border-ink/10`}>${money(data.revenue.daily_total)}</td>
                  <td className={tdN}>${money(data.revenue.history_total)}</td>
                  <td className={`${tdN} ${diffColor(data.revenue.diff)}`}>${money(data.revenue.diff)}</td>
                </tr>
              )}
            </tbody>
          </table>

          <div className="rounded border border-ink/10 bg-[#fcfcfb] p-3 text-[11px] text-ink/60">
            Code mapping (dim_room_category.room_class):{" "}
            {Object.entries(data.room_class_mapping).map(([code, cat]) => `${code}→${cat}`).join(" · ")}
            <br />
            Revenue Daily = Integrity Room Revenue by category (account suffix 01-06, confirmed).
            Revenue History = sum of statroomtype by category. Revenue Daily only exists if the day has
            real Integrity ingestion (the Tab 6.4 backup doesn&apos;t carry this breakdown).
          </div>
        </>
      )}
    </div>
  );
}

type MarketRow = {
  market_code: string; rooms: number; persons: number;
  noshow_rooms: number; cancel_rooms: number; pct_of_total: number;
};
type KpiGroupRow = {
  kpi_group: string; market_codes: string[]; rooms: number; persons: number;
  noshow_rooms: number; cancel_rooms: number; pct_of_total: number;
};
type MarketSegmentSide = {
  rows: MarketRow[]; by_kpi_group: KpiGroupRow[]; total_rooms: number; total_persons: number;
};
type MarketSegmentReport = {
  business_date: string;
  market_names: Record<string, string>;
  today: MarketSegmentSide;
  mtd: MarketSegmentSide;
};

const COM_CODES = new Set(["COM"]);

function KpiGroupTable({ label, data }: { label: string; data: { by_kpi_group: KpiGroupRow[]; total_rooms: number; total_persons: number } }) {
  return (
    <div>
      <div className="mb-1 text-[11px] uppercase tracking-wide text-ink/60">{label} — by Channel (KPI)</div>
      <table className="w-full rounded-lg border border-ink/10 text-xs">
        <thead className="bg-[#fcfcfb]"><tr>
          <th className={th}>Channel</th><th className={th}>Market Codes Included</th>
          <th className={thN}>RN</th><th className={thN}>Pax</th>
          <th className={thN}>No Show</th><th className={thN}>Cancel</th>
          <th className={thN}>% of Total RN</th>
        </tr></thead>
        <tbody>
          {data.by_kpi_group.map((g) => (
            <tr key={g.kpi_group} className={`border-t border-ink/8 ${g.kpi_group === "Unmapped" ? "bg-amber-500/10" : ""}`}>
              <td className={`${td} font-medium ${g.kpi_group === "Unmapped" ? "text-amber-600" : ""}`}>{g.kpi_group}</td>
              <td className="px-3 py-1.5 font-mono text-ink/60">{g.market_codes.join(" + ") || "—"}</td>
              <td className={`${tdN} ${countColor(g.rooms)}`}>{num(g.rooms)}</td>
              <td className={`${tdN} ${countColor(g.persons)}`}>{num(g.persons)}</td>
              <td className={`${tdN} ${countColor(g.noshow_rooms)}`}>{num(g.noshow_rooms)}</td>
              <td className={`${tdN} ${countColor(g.cancel_rooms)}`}>{num(g.cancel_rooms)}</td>
              <td className={tdN}>{pct(g.pct_of_total)}</td>
            </tr>
          ))}
          <tr className="border-t-2 border-ink/15 bg-[#fcfcfb] font-bold">
            <td className={td} colSpan={2}>TOTAL</td>
            <td className={`${tdN} ${countColor(data.total_rooms)}`}>{num(data.total_rooms)}</td>
            <td className={`${tdN} ${countColor(data.total_persons)}`}>{num(data.total_persons)}</td>
            <td className={tdN}>—</td>
            <td className={tdN}>—</td>
            <td className={tdN}>100.00%</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

function MarketSegmentTable({ label, data, names }: {
  label: string; data: { rows: MarketRow[]; total_rooms: number; total_persons: number };
  names: Record<string, string>;
}) {
  if (data.rows.length === 0)
    return (
      <div>
        <div className="mb-1 text-[11px] uppercase tracking-wide text-ink/60">{label}</div>
        <div className="rounded-lg border border-ink/10 bg-[#fcfcfb] p-4 text-xs text-ink/60">No data.</div>
      </div>
    );
  return (
    <div>
      <div className="mb-1 text-[11px] uppercase tracking-wide text-ink/60">{label}</div>
      <table className="w-full rounded-lg border border-ink/10 text-xs">
        <thead className="bg-[#fcfcfb]"><tr>
          <th className={th}>Market Code</th>
          <th className={thN}>RN</th><th className={thN}>Pax</th>
          <th className={thN}>No Show</th><th className={thN}>Cancel</th>
          <th className={thN}>% of Total RN</th>
        </tr></thead>
        <tbody>
          {data.rows.map((r) => (
            <tr key={r.market_code} className={`border-t border-ink/8 ${COM_CODES.has(r.market_code) ? "bg-amber-500/10" : ""}`}>
              <td className={`${td} ${COM_CODES.has(r.market_code) ? "text-amber-600 font-medium" : ""}`}>
                {names[r.market_code] || r.market_code}
                <span className="ml-1 font-mono text-[10px] text-ink/60">({r.market_code})</span>
              </td>
              <td className={`${tdN} ${countColor(r.rooms)}`}>{num(r.rooms)}</td>
              <td className={`${tdN} ${countColor(r.persons)}`}>{num(r.persons)}</td>
              <td className={`${tdN} ${countColor(r.noshow_rooms)}`}>{num(r.noshow_rooms)}</td>
              <td className={`${tdN} ${countColor(r.cancel_rooms)}`}>{num(r.cancel_rooms)}</td>
              <td className={tdN}>{pct(r.pct_of_total)}</td>
            </tr>
          ))}
          <tr className="border-t-2 border-ink/15 bg-[#fcfcfb] font-bold">
            <td className={td}>TOTAL</td>
            <td className={`${tdN} ${countColor(data.total_rooms)}`}>{num(data.total_rooms)}</td>
            <td className={`${tdN} ${countColor(data.total_persons)}`}>{num(data.total_persons)}</td>
            <td className={tdN}>—</td>
            <td className={tdN}>—</td>
            <td className={tdN}>100.00%</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

function MarketSegment({ day }: { day: string }) {
  const [data, setData] = useState<MarketSegmentReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState("");

  const load = useCallback(async () => {
    setLoading(true); setMsg("");
    try {
      const res = await fetch(`${API_URL}/revenue/market-segment/${day}`, { cache: "no-store" });
      if (!res.ok) throw new Error(`API ${res.status}`);
      setData(await res.json());
    } catch {
      setData(null); setMsg(`No occupancy data for ${day}.`);
    } finally { setLoading(false); }
  }, [day]);

  useEffect(() => { load(); }, [load]);

  return (
    <div className="space-y-4">
      <p className="text-xs text-ink/60">
        Analysis by Market Code (sales channel / COM / In-house) — how many room-nights come
        from each channel, to see what&apos;s affecting the blended ADR. Source: Opera&apos;s XML STATISTICS
        (Tab 1/2.4) — no data if the day doesn&apos;t have that XML ingested.
      </p>
      {loading && <div className="text-sm text-ink/60">Loading…</div>}
      {msg && <div className="rounded border border-ink/10 bg-[#fcfcfb] p-3 text-sm text-ink/75">{msg}</div>}
      {data && (
        <>
          <KpiGroupTable label={`Today — ${data.business_date}`} data={data.today} />
          <KpiGroupTable label="Month to Day" data={data.mtd} />
          <MarketSegmentTable label={`Today — ${data.business_date} (by Market Code)`} data={data.today} names={data.market_names} />
          <MarketSegmentTable label="Month to Day (by Market Code)" data={data.mtd} names={data.market_names} />
        </>
      )}
    </div>
  );
}
