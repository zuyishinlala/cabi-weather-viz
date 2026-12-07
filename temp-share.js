// ============================================================================
// Q2 — E-bike share by daily temperature (Must-have in the requirements doc:
// "Temperature–bike share comparison, paired with average daily bike trip counts").
// Loaded by monthly.js; adds its own card below the monthly bar chart
// (in the "E-bike vs. classic" tab).
// Data: get_daily_ridership() in Supabase (same source as the scatter plot).
// Season buttons let readers test the claim within one season, so the
// temperature pattern is not just a seasonal effect.
// ============================================================================
import * as d3 from "https://cdn.jsdelivr.net/npm/d3@7/+esm";
import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";

const V = new URL(import.meta.url).search;
const { SUPABASE_URL, SUPABASE_ANON_KEY } = await import(`./config.js${V}`);

const BANDS = [
  { lo: -Infinity, hi: 40, label: "Below 40°F" },
  { lo: 40, hi: 50, label: "40–49°F" },
  { lo: 50, hi: 60, label: "50–59°F" },
  { lo: 60, hi: 70, label: "60–69°F" },
  { lo: 70, hi: 80, label: "70–79°F" },
  { lo: 80, hi: Infinity, label: "80°F and above" },
];
const dayWord = (n) => `${n} day${n === 1 ? "" : "s"}`;
const SHORT = ["< 40°F", "40–49°F", "50–59°F", "60–69°F", "70–79°F", "≥ 80°F"];
const DUR = 500;
const MIN_DAYS = 5; // bands with fewer days are faded and left out of the takeaways
const RADIUS = 5;
const fmtInt = d3.format(",.0f");
const fmtPct = (v) => `${(v * 100).toFixed(1)}%`;
const parseISO = d3.timeParse("%Y-%m-%d");

const SEASONS = {
  all: { label: "All year", months: null },
  winter: { label: "Winter (Dec–Feb)", months: [12, 1, 2] },
  spring: { label: "Spring (Mar–May)", months: [3, 4, 5] },
  summer: { label: "Summer (Jun–Aug)", months: [6, 7, 8] },
  fall: { label: "Fall (Sep–Nov)", months: [9, 10, 11] },
};
const state = { mode: "count", show: { classic: true, electric: true }, season: "all" };

// ---------------------------------------------------------------- Mount
const card = document.createElement("section");
card.className = "card mb-card ts-card";
card.innerHTML = `
  <div class="mb-head">
    <h2 class="mb-title" id="ts-title">E-bike share by daily temperature</h2>
    <div class="mb-toggle" role="group" aria-label="Chart view">
      <button type="button" data-mode="count" aria-pressed="true">Trips per day</button>
      <button type="button" data-mode="share" aria-pressed="false">E-bike share</button>
    </div>
  </div>
  <div class="mb-desc">
    <p class="mb-desc-q">Does temperature change how many people ride, and which bike they pick?</p>
    <p class="mb-desc-how">Each bar groups days by their average temperature.</p>
    <p class="mb-desc-notice"><span class="mb-desc-tag">Notice</span><span>Warmer days bring more riders, while colder days lean more on e-bikes. Use the season buttons to check whether the pattern holds within a single season.</span></p>
  </div>
  <p class="ts-sub" id="ts-sub">Loading…</p>
  <div class="mb-legend">
    <button type="button" class="mb-key" data-series="electric" aria-pressed="true"><span class="mb-swatch mb-electric"></span>E-bike (% = share of trips)</button>
    <button type="button" class="mb-key" data-series="classic" aria-pressed="true"><span class="mb-swatch mb-classic"></span>Classic bike</button>
  </div>
  <div class="ts-seasons" role="group" aria-label="Season">
    ${Object.entries(SEASONS).map(([k, s]) => `<button type="button" data-season="${k}" aria-pressed="${k === "all"}">${s.label}</button>`).join("")}
  </div>
  <div id="ts-chart" class="mb-chart ts-chart"></div>
  <div id="ts-tooltip" class="tooltip mb-tip" role="tooltip" hidden></div>
  <div class="mb-insights" id="ts-insights"></div>
  <p class="ts-note">Daily average temperature from NOAA at Reagan National Airport (DCA). Trip counts come from the project's sample of 2025 D.C. trips, so they show relative patterns, not the full system total.</p>`;

const mount = document.getElementById("monthly-mount");          // the "E-bike vs. classic" tab
const monthlyCard = document.querySelector(".mb-card:not(.ts-card)");
if (mount) mount.appendChild(card);
else if (monthlyCard) monthlyCard.after(card);
else document.querySelector(".viz-root")?.appendChild(card);

const $ = (id) => document.getElementById(id);

// ---------------------------------------------------------------- Data
let all = [];   // every day from Supabase
let rows = [];  // one row per temperature band for the selected season

async function loadDays() {
  const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  const out = [];
  for (let from = 0; ; from += 1000) {   // PostgREST returns at most 1000 rows per call
    const { data, error } = await sb.rpc("get_daily_ridership", { p_station: null }).range(from, from + 999);
    if (error) throw error;
    out.push(...data);
    if (data.length < 1000) break;
  }
  return out.map((r) => ({
    day: r.day,
    date: parseISO(r.day),
    tavg: r.tavg_f == null ? null : +r.tavg_f,
    total: +r.trips,
    electric: +r.electric_trips,
    classic: +r.classic_trips,
  }));
}

function summarise() {
  const months = SEASONS[state.season].months;
  const inRange = all.filter((d) => !months || months.includes(d.date.getMonth() + 1));
  const withTemp = inRange.filter((d) => d.tavg != null);
  rows = BANDS.map((b, i) => {
    const days = withTemp.filter((d) => d.tavg >= b.lo && d.tavg < b.hi);
    const n = days.length;
    const electric = d3.sum(days, (d) => d.electric), classic = d3.sum(days, (d) => d.classic), total = d3.sum(days, (d) => d.total);
    return {
      i, band: b.label, short: SHORT[i], days: n, electric, classic, total,
      electricAvg: n ? electric / n : 0,
      classicAvg: n ? classic / n : 0,
      totalAvg: n ? total / n : 0,
      share: total ? electric / total : 0,
      classicShare: total ? classic / total : 0,
    };
  });
  const missing = inRange.length - withTemp.length;
  $("ts-sub").textContent = inRange.length
    ? `All stations · 2025 · ${SEASONS[state.season].label} · ${dayWord(withTemp.length)}` +
      (missing ? ` (${missing} without a temperature reading left out)` : "") +
      " · bars = average trips per day in each temperature band" +
      (rows.some((d) => d.days > 0 && d.days < MIN_DAYS) ? ` · faded bars have fewer than ${MIN_DAYS} days` : "")
    : "No days in the selected season.";
}

function renderInsights() {
  const used = rows.filter((d) => d.days >= MIN_DAYS);
  if (used.length < 2) { $("ts-insights").innerHTML = ""; return; }
  const hi = d3.greatest(used, (d) => d.share);
  const lo = d3.least(used, (d) => d.share);
  const busiest = d3.greatest(used, (d) => d.totalAvg);
  const quietest = d3.least(used, (d) => d.totalAvg);
  $("ts-insights").innerHTML = `
    <div class="mb-ins">
      <div class="mb-ins-label">E-bike share</div>
      <div class="mb-ins-main mb-ins-range"><span><b>${fmtPct(hi.share)}</b> ${hi.short}</span><i>→</i><span><b>${fmtPct(lo.share)}</b> ${lo.short}</span></div>
      <div class="mb-ins-sub">${(Math.abs(hi.share - lo.share) * 100).toFixed(1)} points apart between those bands</div>
    </div>
    <div class="mb-ins">
      <div class="mb-ins-label">Busiest band</div>
      <div class="mb-ins-main"><b>${busiest.short}</b> · ${fmtInt(busiest.totalAvg)} trips/day</div>
      <div class="mb-ins-sub">${(busiest.totalAvg / quietest.totalAvg).toFixed(1)}× the ${quietest.short} average (${fmtInt(quietest.totalAvg)})</div>
    </div>
    <div class="mb-ins">
      <div class="mb-ins-label">What it suggests</div>
      <div class="mb-ins-main ts-ins-text">${hi.i < lo.i ? "Colder days lean more on e-bikes" : "Warmer days lean more on e-bikes"}</div>
      <div class="mb-ins-sub">Based on bands with at least ${MIN_DAYS} days · ${hi.i < lo.i ? "classic bikes gain share as it warms up" : "classic bikes gain share as it cools down"}</div>
    </div>`;
}

// ---------------------------------------------------------------- Chart
let svg, x, y, gGrid, gY, yTitle, gBars, plotRight;
const m = { top: 36, right: 24, bottom: 52, left: 64 };

function segments(d) {
  const share = state.mode === "share";
  const c = state.show.classic ? (share ? d.classicShare : d.classicAvg) : 0;
  const e = state.show.electric ? (share ? d.share : d.electricAvg) : 0;
  return { c, e, top: d.days ? c + e : 0 };
}

function topLabel(d) {
  if (!d.days) return "no days";
  const { show, mode } = state;
  if (mode === "share") return show.electric ? "" : fmtPct(d.classicShare);
  if (show.electric && show.classic) return fmtInt(d.totalAvg);
  return fmtInt(show.electric ? d.electricAvg : d.classicAvg);
}

function build(intro = false) {
  const host = $("ts-chart");
  host.innerHTML = "";
  // Skip while the tab is hidden (zero size); it is built when the tab is shown.
  if (!rows.length || host.clientWidth === 0) { svg = null; return; }
  const W = host.clientWidth, H = host.clientHeight;
  plotRight = W - m.right;

  svg = d3.select(host).append("svg").attr("width", W).attr("height", H)
    .attr("role", "img")
    .attr("aria-label", "Stacked bar chart of average daily trips by temperature band, split into classic and electric bikes");

  x = d3.scaleBand().domain(rows.map((d) => d.i)).range([m.left, plotRight]).paddingInner(0.3).paddingOuter(0.15);
  y = d3.scaleLinear().range([H - m.bottom, m.top]);

  const hoverCol = svg.append("rect").attr("class", "mb-hover-col").attr("rx", 6)
    .attr("y", m.top - 24).attr("height", H - m.bottom - m.top + 24).attr("width", x.step()).style("opacity", 0);

  gGrid = svg.append("g").attr("class", "grid mb-grid").attr("transform", `translate(${m.left},0)`);
  const gX = svg.append("g").attr("class", "axis mb-axis").attr("transform", `translate(0,${H - m.bottom})`)
    .call(d3.axisBottom(x).tickFormat((i) => SHORT[i]).tickSize(0).tickPadding(10));
  gX.select(".domain").remove();
  // second line under each band: how many days it averages over (the denominator)
  gX.selectAll(".tick").append("text").attr("class", "ts-days").attr("y", 30).attr("text-anchor", "middle")
    .text((i) => dayWord(rows[i].days));
  svg.append("text").attr("class", "axis-title").attr("x", (m.left + plotRight) / 2).attr("y", H - 4)
    .attr("text-anchor", "middle").text("Daily average temperature (°F)");
  gY = svg.append("g").attr("class", "axis mb-axis").attr("transform", `translate(${m.left},0)`);
  yTitle = svg.append("text").attr("class", "axis-title").attr("transform", "rotate(-90)")
    .attr("x", -(m.top + H - m.bottom) / 2).attr("y", 12).attr("text-anchor", "middle");
  svg.append("line").attr("class", "mb-baseline").attr("x1", m.left).attr("x2", plotRight)
    .attr("y1", H - m.bottom).attr("y2", H - m.bottom);

  const defs = svg.append("defs");
  const uid = Math.random().toString(36).slice(2, 8);
  defs.selectAll("clipPath").data(rows).join("clipPath")
    .attr("id", (d) => `ts-clip-${uid}-${d.i}`)
    .append("rect").attr("class", "ts-clip")
    .attr("x", (d) => x(d.i)).attr("width", x.bandwidth())
    .attr("rx", RADIUS).attr("y", H - m.bottom).attr("height", RADIUS);

  gBars = svg.append("g").selectAll("g").data(rows, (d) => d.i).join("g").attr("class", "mb-bar");
  const inner = gBars.append("g").attr("clip-path", (d) => `url(#ts-clip-${uid}-${d.i})`);
  inner.append("rect").attr("class", "mb-classic").attr("x", (d) => x(d.i)).attr("width", x.bandwidth())
    .attr("y", H - m.bottom).attr("height", 0);
  inner.append("rect").attr("class", "mb-electric").attr("x", (d) => x(d.i)).attr("width", x.bandwidth())
    .attr("y", H - m.bottom).attr("height", 0);
  inner.append("line").attr("class", "mb-seam").attr("x1", (d) => x(d.i)).attr("x2", (d) => x(d.i) + x.bandwidth())
    .attr("y1", H - m.bottom).attr("y2", H - m.bottom);
  gBars.append("text").attr("class", "mb-label mb-l1").attr("text-anchor", "middle")
    .attr("x", (d) => x(d.i) + x.bandwidth() / 2).attr("y", H - m.bottom - 8);
  gBars.append("text").attr("class", "mb-in").attr("text-anchor", "middle")
    .attr("x", (d) => x(d.i) + x.bandwidth() / 2).attr("y", H - m.bottom);

  svg.append("g").selectAll("rect").data(rows).join("rect")
    .attr("class", "mb-hit")
    .attr("x", (d) => x(d.i) - (x.step() - x.bandwidth()) / 2).attr("width", x.step())
    .attr("y", m.top - 24).attr("height", H - m.top - m.bottom + 24)
    .attr("tabindex", 0)
    .attr("aria-label", (d) => `${d.band}: ${dayWord(d.days)}, ${fmtInt(d.totalAvg)} trips per day, ${fmtPct(d.share)} e-bike`)
    .on("pointerenter pointermove focus", (ev, d) => {
      hoverCol.attr("x", x(d.i) - (x.step() - x.bandwidth()) / 2).style("opacity", 1);
      gBars.classed("mb-dim", (b) => b !== d);
      showTip(d);
    })
    .on("pointerleave blur", () => { hoverCol.style("opacity", 0); gBars.classed("mb-dim", false); hideTip(); });

  update(intro ? "intro" : false);
}

function update(animate = true) {
  if (!svg) return;
  const share = state.mode === "share";
  const base = y.range()[0];
  const t = svg.transition().duration(animate ? DUR : 0).ease(d3.easeCubicInOut);
  const both = state.show.classic && state.show.electric;

  // rows are rebuilt when the season changes — rebind them (keyed by band)
  gBars = gBars.data(rows, (d) => d.i);
  svg.selectAll(".ts-clip").data(rows);
  svg.selectAll(".mb-hit").data(rows);

  y.domain([0, share ? 1 : (d3.max(rows, (d) => segments(d).top) || 1) * 1.15]);
  if (!share) y.nice(6);
  gGrid.transition(t).call(d3.axisLeft(y).ticks(6).tickSize(-(plotRight - m.left)).tickFormat(""));
  gY.transition(t).call(d3.axisLeft(y).ticks(6).tickSize(0).tickPadding(8).tickFormat(share ? d3.format(".0%") : d3.format(",")));
  gY.select(".domain").remove();
  yTitle.text(share ? "Share of trips" : both ? "Average trips per day"
    : `Average ${state.show.electric ? "e-bike" : "classic"} trips per day`);

  const yTop = (d) => y(segments(d).top);
  const yMid = (d) => y(d.days ? segments(d).c : 0);
  const bars = (sel) => animate === "intro"
    ? sel.transition(t).delay((d, i) => i * 60).duration(DUR + 200)
    : sel.transition(t);

  bars(gBars.select(".mb-classic")).attr("y", yMid).attr("height", (d) => base - yMid(d));
  bars(gBars.select(".mb-electric")).attr("y", yTop).attr("height", (d) => yMid(d) - yTop(d));
  bars(gBars.select(".mb-seam")).attr("y1", yMid).attr("y2", yMid).style("opacity", both ? 1 : 0);
  bars(svg.selectAll(".ts-clip")).attr("y", yTop).attr("height", (d) => base - yTop(d) + RADIUS);

  gBars.classed("ts-few", (d) => d.days > 0 && d.days < MIN_DAYS);
  gBars.select(".mb-l1").text(topLabel).classed("ts-empty", (d) => !d.days);
  bars(gBars.select(".mb-l1")).attr("y", (d) => yTop(d) - 8);
  gBars.select(".mb-in").text((d) => `${Math.round(d.share * 100)}%`);
  bars(gBars.select(".mb-in")).attr("y", (d) => yTop(d) + 17)
    .style("opacity", (d) => (d.days && state.show.electric && yMid(d) - yTop(d) >= 24 ? 1 : 0));
  svg.selectAll(".ts-days").text((i) => dayWord(rows[i].days));

  $("ts-title").textContent = share ? "E-bike vs. classic share of trips by daily temperature" : "E-bike share by daily temperature";
}

const tip = $("ts-tooltip");
function showTip(d) {
  if (!d.days) {
    tip.innerHTML = `<div class="tt-title">${d.band}</div><div class="row"><span>No days in this band for this season</span></div>`;
  } else {
    tip.innerHTML = `
      <div class="tt-title">${d.band}</div>
      <div class="mb-tip-big">${fmtInt(d.totalAvg)} <span>trips / day</span></div>
      <div class="mb-tip-bar"><span style="width:${(d.share * 100).toFixed(1)}%"></span></div>
      <div class="row"><span><i class="mb-swatch mb-electric"></i>E-bike</span><span>${fmtInt(d.electricAvg)} · ${fmtPct(d.share)}</span></div>
      <div class="row"><span><i class="mb-swatch mb-classic"></i>Classic</span><span>${fmtInt(d.classicAvg)} · ${fmtPct(d.classicShare)}</span></div>
      <div class="row"><span>Days in this band</span><span>${d.days}</span></div>
      <div class="row"><span>Trips in this band</span><span>${fmtInt(d.total)}</span></div>
      ${d.days < MIN_DAYS ? `<div class="tag">Only ${dayWord(d.days)}: read with caution</div>` : ""}`;
  }
  tip.hidden = false;
  const cr = card.getBoundingClientRect(), hr = $("ts-chart").getBoundingClientRect();
  const cx = hr.left - cr.left + x(d.i) + x.bandwidth() / 2;
  const top = hr.top - cr.top + y(segments(d).top);
  const tw = tip.offsetWidth, th = tip.offsetHeight;
  tip.style.left = `${cx + 20 + tw > cr.width ? cx - tw - 20 : cx + 20}px`;
  tip.style.top = `${Math.max(8, Math.min(top - th / 2, cr.height - th - 8))}px`;
}
function hideTip() { tip.hidden = true; }

// ---------------------------------------------------------------- Controls
card.querySelectorAll(".mb-toggle button").forEach((b) => b.addEventListener("click", () => {
  state.mode = b.dataset.mode;
  card.querySelectorAll(".mb-toggle button").forEach((o) => o.setAttribute("aria-pressed", String(o === b)));
  update();
}));
card.querySelectorAll(".mb-key").forEach((b) => b.addEventListener("click", () => {
  const s = b.dataset.series, other = s === "classic" ? "electric" : "classic";
  if (state.show[s] && !state.show[other]) state.show[other] = true;
  else state.show[s] = !state.show[s];
  card.querySelectorAll(".mb-key").forEach((k) => k.setAttribute("aria-pressed", String(state.show[k.dataset.series])));
  update();
}));

card.querySelectorAll(".ts-seasons button").forEach((b) => b.addEventListener("click", () => {
  state.season = b.dataset.season;
  card.querySelectorAll(".ts-seasons button").forEach((o) => o.setAttribute("aria-pressed", String(o === b)));
  if (!all.length) return;
  summarise();
  renderInsights();
  if (svg) update(); else build();
}));

// ---------------------------------------------------------------- Init
try {
  all = await loadDays();
  summarise();
  renderInsights();
  const io = new IntersectionObserver((entries) => {
    if (entries.some((e) => e.isIntersecting)) { io.disconnect(); build(true); }
  }, { threshold: 0.25 });
  io.observe(card);
} catch (e) {
  console.error(e);
  $("ts-sub").textContent = `Could not load data: ${e.message}`;
}
let resizeTimer;
window.addEventListener("resize", () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => build(), 150); });
// also build when the tab becomes visible
new ResizeObserver(() => { if (!svg && all.length && $("ts-chart").clientWidth > 0) build(true); }).observe($("ts-chart"));
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => build());
