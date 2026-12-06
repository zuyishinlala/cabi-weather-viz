// ============================================================================
// Monthly trips by bike type (e-bike vs classic) — NEW, self-contained module.
// Adds its own card below the "Outlier days" table.
// Data: monthly_bike_type.json (exported from the team notebook) — no Supabase needed.
//
// Interactions
//  • View toggle: average trips per day  ↔  e-bike / classic share (100%)
//  • Click a legend item to show / hide that bike type
//  • Hover a bar for details; click a bar to select that month
//  Only touches its own card — the scatter plot and table are left as they are.
// ============================================================================
import * as d3 from "https://cdn.jsdelivr.net/npm/d3@7/+esm";

const V = new URL(import.meta.url).search; // ?v=<hash> from index.html
const DATA_URL = `monthly_bike_type.json${V}`;
const DATA_YEAR = 2025;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const BUSY_FACTOR = 1.1; // "busy" month = average daily trips ≥ yearly daily average + 10%
const DUR = 500;
const RADIUS = 5;
const fmtInt = d3.format(",.0f");
const fmtPct = (v) => `${(v * 100).toFixed(1)}%`;

const state = {
  mode: "count",                         // "count" | "share"
  show: { classic: true, electric: true },
  selected: null,                        // month number or null
};

// ---------------------------------------------------------------- Mount
const link = document.createElement("link");
link.rel = "stylesheet";
link.href = `monthly.css${V}`;
document.head.appendChild(link);

const card = document.createElement("section");
card.className = "card mb-card";
card.innerHTML = `
  <div class="mb-head">
    <div>
      <p class="mb-eyebrow">Monthly ridership · ${DATA_YEAR}</p>
      <h2 id="mb-title" class="mb-title">Average daily trips by month — e-bike vs. classic bike</h2>
      <p class="mb-sub" id="mb-sub"></p>
    </div>
    <div class="mb-toggle" role="group" aria-label="Chart view">
      <button type="button" data-mode="count" aria-pressed="true">Trips per day</button>
      <button type="button" data-mode="share" aria-pressed="false">E-bike share</button>
    </div>
  </div>
  <div class="mb-kpis" id="mb-kpis"></div>
  <div class="mb-legend">
    <button type="button" class="mb-key" data-series="electric" aria-pressed="true"><span class="mb-swatch mb-electric"></span>Electric bike</button>
    <button type="button" class="mb-key" data-series="classic" aria-pressed="true"><span class="mb-swatch mb-classic"></span>Classic bike</button>
    <span class="mb-key-static"><span class="mb-swatch mb-busy-swatch"></span>Busy month (≥ +10% vs. yearly average)</span>
    <span class="mb-chips" id="mb-chips"></span>
  </div>
  <div id="mb-chart" class="mb-chart"></div>
  <div id="mb-tooltip" class="tooltip mb-tip" role="tooltip" hidden></div>
  <p class="caption mb-caption" id="mb-caption"></p>`;

const tableCard = document.getElementById("table")?.closest(".card");
const footer = document.querySelector(".viz-root > footer");
if (tableCard) tableCard.after(card);
else if (footer) footer.before(card);
else document.querySelector(".viz-root")?.appendChild(card);

const $ = (id) => document.getElementById(id);

// ---------------------------------------------------------------- Data
let rows = [];
let stats = { dailyMean: 0, threshold: 0 };

async function load() {
  const res = await fetch(DATA_URL);
  if (!res.ok) throw new Error(`${DATA_URL} not found (${res.status})`);
  const data = await res.json();
  return data.map((r) => {
    const days = +r.days;
    const electric = +r.electric_trips, classic = +r.classic_trips, total = +r.total_trips;
    return {
      month: +r.month, days, electric, classic, total,
      electricAvg: electric / days,
      classicAvg: classic / days,
      totalAvg: total / days,
      share: total ? electric / total : 0,
      classicShare: total ? classic / total : 0,
    };
  }).sort((a, b) => a.month - b.month);
}

function computeStats() {
  const days = d3.sum(rows, (d) => d.days);
  const dailyMean = days ? d3.sum(rows, (d) => d.total) / days : 0;
  const threshold = dailyMean * BUSY_FACTOR;
  rows.forEach((d) => { d.busy = d.totalAvg >= threshold; });
  stats = { dailyMean, threshold };
}

function renderKpis() {
  const peak = d3.greatest(rows, (d) => d.totalAvg);
  const overall = d3.sum(rows, (d) => d.electric) / d3.sum(rows, (d) => d.total);
  const busy = rows.filter((d) => d.busy).length;
  const kpis = [
    ["Peak month", MONTHS_LONG[peak.month - 1], `${fmtInt(peak.totalAvg)} trips/day`],
    ["E-bike share", fmtPct(overall), "of all trips"],
    ["Busy months", `${busy} of ${rows.length}`, `≥ ${fmtInt(stats.threshold)} trips/day`],
  ];
  $("mb-kpis").innerHTML = kpis.map(([l, v, s]) =>
    `<div class="mb-kpi"><div class="label">${l}</div><div class="value">${v}</div><div class="mb-kpi-sub">${s}</div></div>`).join("");
}

// Segment heights for the current mode / visible series.
function segments(d) {
  const share = state.mode === "share";
  const c = state.show.classic ? (share ? d.classicShare : d.classicAvg) : 0;
  const e = state.show.electric ? (share ? d.share : d.electricAvg) : 0;
  return { c, e, top: c + e };
}

function labelText(d) {
  const { show, mode } = state;
  if (mode === "share") {
    if (show.electric && !show.classic) return [fmtPct(d.share), ""];
    if (show.classic && !show.electric) return [fmtPct(d.classicShare), ""];
    return [`${(d.share * 100).toFixed(0)}%`, ""];
  }
  if (show.electric && show.classic) return [fmtInt(d.totalAvg), `${(d.share * 100).toFixed(0)}% e`];
  if (show.electric) return [fmtInt(d.electricAvg), ""];
  if (show.classic) return [fmtInt(d.classicAvg), ""];
  return ["", ""];
}

// ---------------------------------------------------------------- Chart
let svg, x, y, gGrid, gX, gY, yTitle, gBars, gLines, plotRight;
const m = { top: 44, right: 72, bottom: 36, left: 60 };

function build(intro = false) {
  const host = $("mb-chart");
  host.innerHTML = "";
  if (!rows.length) return;
  const W = host.clientWidth, H = host.clientHeight;
  plotRight = W - m.right;

  svg = d3.select(host).append("svg").attr("width", W).attr("height", H)
    .attr("role", "img")
    .attr("aria-label", "Stacked bar chart of trips per month, split into classic and electric bikes");

  x = d3.scaleBand().domain(rows.map((d) => d.month)).range([m.left, plotRight]).paddingInner(0.32).paddingOuter(0.18);
  y = d3.scaleLinear().range([H - m.bottom, m.top]);

  // busy-month background bands + hover column
  const bands = svg.append("g");
  bands.selectAll("rect").data(rows.filter((d) => d.busy)).join("rect")
    .attr("class", "mb-busy-band")
    .attr("x", (d) => x(d.month) - (x.step() - x.bandwidth()) / 2).attr("width", x.step())
    .attr("y", m.top - 30).attr("height", H - m.bottom - m.top + 30).attr("rx", 6);
  const hoverCol = svg.append("rect").attr("class", "mb-hover-col").attr("rx", 6)
    .attr("y", m.top - 30).attr("height", H - m.bottom - m.top + 30).attr("width", x.step()).style("opacity", 0);

  gGrid = svg.append("g").attr("class", "grid mb-grid").attr("transform", `translate(${m.left},0)`);
  gX = svg.append("g").attr("class", "axis mb-axis").attr("transform", `translate(0,${H - m.bottom})`)
    .call(d3.axisBottom(x).tickFormat((mo) => MONTHS[mo - 1]).tickSize(0).tickPadding(10));
  gX.select(".domain").remove();
  gX.selectAll(".tick text").classed("mb-busy-tick", (mo) => rows.find((d) => d.month === mo)?.busy);
  gY = svg.append("g").attr("class", "axis mb-axis").attr("transform", `translate(${m.left},0)`);
  yTitle = svg.append("text").attr("class", "axis-title").attr("transform", "rotate(-90)")
    .attr("x", -(m.top + H - m.bottom) / 2).attr("y", 14).attr("text-anchor", "middle");
  svg.append("line").attr("class", "mb-baseline").attr("x1", m.left).attr("x2", plotRight)
    .attr("y1", H - m.bottom).attr("y2", H - m.bottom);

  // bars: each bar is clipped by a rounded rect, so only the top corners are rounded
  const defs = svg.append("defs");
  const uid = Math.random().toString(36).slice(2, 8);
  defs.selectAll("clipPath").data(rows).join("clipPath")
    .attr("id", (d) => `mb-clip-${uid}-${d.month}`)
    .append("rect").attr("class", "mb-clip")
    .attr("x", (d) => x(d.month)).attr("width", x.bandwidth())
    .attr("rx", RADIUS).attr("y", H - m.bottom).attr("height", RADIUS);

  gBars = svg.append("g").selectAll("g").data(rows, (d) => d.month).join("g").attr("class", "mb-bar");
  const inner = gBars.append("g").attr("clip-path", (d) => `url(#mb-clip-${uid}-${d.month})`);
  inner.append("rect").attr("class", "mb-classic").attr("x", (d) => x(d.month)).attr("width", x.bandwidth())
    .attr("y", H - m.bottom).attr("height", 0);
  inner.append("rect").attr("class", "mb-electric").attr("x", (d) => x(d.month)).attr("width", x.bandwidth())
    .attr("y", H - m.bottom).attr("height", 0);
  inner.append("line").attr("class", "mb-seam").attr("x1", (d) => x(d.month)).attr("x2", (d) => x(d.month) + x.bandwidth())
    .attr("y1", H - m.bottom).attr("y2", H - m.bottom);
  gBars.append("rect").attr("class", "mb-sel-ring").attr("x", (d) => x(d.month) - 3).attr("width", x.bandwidth() + 6)
    .attr("rx", RADIUS + 2).attr("y", H - m.bottom).attr("height", 0);

  const lbl = gBars.append("text").attr("class", "mb-label").attr("text-anchor", "middle")
    .attr("x", (d) => x(d.month) + x.bandwidth() / 2).attr("y", H - m.bottom - 8);
  lbl.append("tspan").attr("class", "mb-l1").attr("x", (d) => x(d.month) + x.bandwidth() / 2);
  lbl.append("tspan").attr("class", "mb-l2").attr("x", (d) => x(d.month) + x.bandwidth() / 2);

  // reference lines with inline labels at the right edge
  gLines = svg.append("g").attr("class", "mb-lines");
  const refs = [["avg", "mb-avg", "Avg"], ["busy", "mb-busy-line", "Busy"]];
  refs.forEach(([key, cls, name]) => {
    const g = gLines.append("g").attr("class", `mb-ref mb-ref-${key}`);
    g.append("line").attr("class", cls).attr("x1", m.left).attr("x2", plotRight);
    const t = g.append("text").attr("class", "mb-ref-label").attr("x", plotRight + 8).attr("dy", "0.32em");
    t.append("tspan").attr("class", "mb-ref-name").text(name + " ");
    t.append("tspan").attr("class", "mb-ref-val");
  });

  // hit targets: whole column
  svg.append("g").selectAll("rect").data(rows).join("rect")
    .attr("class", "mb-hit")
    .attr("x", (d) => x(d.month) - (x.step() - x.bandwidth()) / 2).attr("width", x.step())
    .attr("y", m.top - 30).attr("height", H - m.top - m.bottom + 30)
    .attr("tabindex", 0).attr("role", "button")
    .attr("aria-label", (d) => `${MONTHS_LONG[d.month - 1]}: ${fmtInt(d.totalAvg)} trips per day, ${fmtPct(d.share)} e-bike`)
    .on("pointerenter pointermove", (ev, d) => {
      hoverCol.attr("x", x(d.month) - (x.step() - x.bandwidth()) / 2).style("opacity", 1);
      hover(d); showTip(d);
    })
    .on("pointerleave", () => { hoverCol.style("opacity", 0); hover(null); hideTip(); })
    .on("click", (ev, d) => select(state.selected === d.month ? null : d.month))
    .on("keydown", (ev, d) => {
      if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); select(state.selected === d.month ? null : d.month); }
    });

  update(intro ? "intro" : false);
}

function update(animate = true) {
  if (!svg) return;
  const share = state.mode === "share";
  const base = y.range()[0];
  const t = svg.transition().duration(animate ? DUR : 0).ease(d3.easeCubicInOut);

  const both = state.show.classic && state.show.electric;
  const yMax = share ? 1 : Math.max(d3.max(rows, (d) => segments(d).top) || 0, both ? stats.threshold : 0) * 1.1;
  y.domain([0, yMax || 1]);
  if (!share) y.nice(5);

  gGrid.transition(t).call(d3.axisLeft(y).ticks(5).tickSize(-(plotRight - m.left)).tickFormat(""));
  gY.transition(t).call(d3.axisLeft(y).ticks(5).tickSize(0).tickPadding(8).tickFormat(share ? d3.format(".0%") : d3.format("~s")));
  gY.select(".domain").remove();
  yTitle.text(share ? "Share of trips" : both ? "Average trips per day"
    : `Average ${state.show.electric ? "e-bike" : "classic"} trips per day`);

  // classic sits at the bottom, electric on top
  const yTop = (d) => y(segments(d).top);
  const yMid = (d) => y(segments(d).c);
  const bars = (sel) => animate === "intro"
    ? sel.transition(t).delay((d, i) => i * 45).duration(DUR + 200)
    : sel.transition(t);

  bars(gBars.select(".mb-classic")).attr("y", yMid).attr("height", (d) => base - yMid(d));
  bars(gBars.select(".mb-electric")).attr("y", yTop).attr("height", (d) => yMid(d) - yTop(d));
  bars(gBars.select(".mb-seam")).attr("y1", yMid).attr("y2", yMid)
    .style("opacity", both ? 1 : 0);
  bars(svg.selectAll(".mb-clip")).attr("y", yTop).attr("height", (d) => base - yTop(d) + RADIUS);
  bars(gBars.select(".mb-sel-ring")).attr("y", (d) => yTop(d) - 3).attr("height", (d) => base - yTop(d) + 3);

  bars(gBars.select(".mb-label")).attr("y", (d) => yTop(d) - 8);
  // big number on top, small "% e" line just above the bar
  gBars.select(".mb-l1").text((d) => labelText(d)[0]).attr("dy", (d) => (labelText(d)[1] ? "-1.2em" : 0));
  gBars.select(".mb-l2").text((d) => labelText(d)[1]).attr("dy", (d) => (labelText(d)[1] ? "1.2em" : 0));

  // reference lines only make sense for total trips per day
  const showLines = !share && both;
  gLines.style("opacity", showLines ? 1 : 0);
  gLines.select(".mb-ref-avg").transition(t).attr("transform", `translate(0,${y(stats.dailyMean)})`);
  gLines.select(".mb-ref-busy").transition(t).attr("transform", `translate(0,${y(stats.threshold)})`);
  gLines.select(".mb-ref-avg .mb-ref-val").text(fmtInt(stats.dailyMean));
  gLines.select(".mb-ref-busy .mb-ref-val").text(fmtInt(stats.threshold));

  $("mb-title").textContent = share ? "E-bike vs. classic share of trips by month" : "Average daily trips by month — e-bike vs. classic bike";
  $("mb-sub").textContent = share
    ? "All stations · each bar = 100% of that month's trips · label = e-bike share"
    : "All stations · each bar = one month · label = trips per day and e-bike share";
  hover(null);
}

function hover(d) {
  gBars?.classed("mb-dim", (b) => {
    if (d) return b !== d;
    return state.selected != null && b.month !== state.selected;
  });
}

const tip = $("mb-tooltip");
function showTip(d) {
  const diff = d.totalAvg / stats.dailyMean - 1;
  tip.innerHTML = `
    <div class="tt-title">${MONTHS_LONG[d.month - 1]} ${DATA_YEAR}${d.busy ? ' <span class="mb-pill">Busy</span>' : ""}</div>
    <div class="mb-tip-big">${fmtInt(d.totalAvg)} <span>trips / day</span></div>
    <div class="mb-tip-bar"><span style="width:${(d.share * 100).toFixed(1)}%"></span></div>
    <div class="row"><span><i class="mb-swatch mb-electric"></i>Electric</span><span>${fmtInt(d.electricAvg)} · ${fmtPct(d.share)}</span></div>
    <div class="row"><span><i class="mb-swatch mb-classic"></i>Classic</span><span>${fmtInt(d.classicAvg)} · ${fmtPct(d.classicShare)}</span></div>
    <div class="row"><span>vs. yearly average</span><span class="${diff >= 0 ? "mb-up" : "mb-down"}">${diff >= 0 ? "▲" : "▼"} ${fmtPct(Math.abs(diff))}</span></div>
    <div class="row"><span>Days with data</span><span>${d.days}</span></div>`;
  tip.hidden = false;
  const cr = card.getBoundingClientRect(), hr = $("mb-chart").getBoundingClientRect();
  const cx = hr.left - cr.left + x(d.month) + x.bandwidth() / 2;
  const top = hr.top - cr.top + y(segments(d).top);
  const tw = tip.offsetWidth, th = tip.offsetHeight;
  tip.style.left = `${cx + 20 + tw > cr.width ? cx - tw - 20 : cx + 20}px`;
  tip.style.top = `${Math.max(8, Math.min(top - th / 2, cr.height - th - 8))}px`;
}
function hideTip() { tip.hidden = true; }

// ---------------------------------------------------------------- Month selection (inside this chart only)
function select(month) {
  state.selected = month;
  hover(null);
  gBars?.classed("mb-selected", (b) => b.month === month);
  $("mb-chips").innerHTML = month == null ? "" :
    `<span class="chip">Selected: <b>${MONTHS_LONG[month - 1]}</b><button type="button" data-clear="month" aria-label="Clear month">×</button></span>`;
  renderCaption();
}

// ---------------------------------------------------------------- Caption
function renderCaption() {
  if (!rows.length) return;
  if (state.selected != null) {
    const d = rows.find((r) => r.month === state.selected);
    const rank = [...rows].sort((a, b) => b.totalAvg - a.totalAvg).findIndex((r) => r.month === d.month) + 1;
    $("mb-caption").textContent =
      `${MONTHS_LONG[d.month - 1]}: ${fmtInt(d.totalAvg)} trips/day (#${rank} of ${rows.length} months` +
      `${d.busy ? ", busy" : ""}), ${fmtPct(d.share)} on e-bikes, ${d.days} days of data.`;
    return;
  }
  const peak = d3.greatest(rows, (d) => d.totalAvg);
  const busy = rows.filter((d) => d.busy).length;
  const hiShare = d3.greatest(rows, (d) => d.share);
  const loShare = d3.least(rows, (d) => d.share);
  $("mb-caption").textContent =
    `Peak ridership is in ${MONTHS_LONG[peak.month - 1]} (${fmtInt(peak.totalAvg)} trips/day); ` +
    `${busy} of ${rows.length} months are busy (≥ ${fmtInt(stats.threshold)} trips/day, 10% above the ${fmtInt(stats.dailyMean)} average). ` +
    `E-bike share is highest in ${MONTHS_LONG[hiShare.month - 1]} (${fmtPct(hiShare.share)}) ` +
    `and lowest in ${MONTHS_LONG[loShare.month - 1]} (${fmtPct(loShare.share)}).`;
}

// ---------------------------------------------------------------- Controls
card.querySelectorAll(".mb-toggle button").forEach((b) => b.addEventListener("click", () => {
  state.mode = b.dataset.mode;
  card.querySelectorAll(".mb-toggle button").forEach((o) => o.setAttribute("aria-pressed", String(o === b)));
  update();
}));
card.querySelectorAll(".mb-key").forEach((b) => b.addEventListener("click", () => {
  const s = b.dataset.series, other = s === "classic" ? "electric" : "classic";
  // never hide both: clicking the only visible series brings the other back
  if (state.show[s] && !state.show[other]) state.show[other] = true;
  else state.show[s] = !state.show[s];
  card.querySelectorAll(".mb-key").forEach((k) => k.setAttribute("aria-pressed", String(state.show[k.dataset.series])));
  update();
}));
$("mb-chips").addEventListener("click", (e) => { if (e.target.dataset?.clear === "month") select(null); });

// ---------------------------------------------------------------- Init
(async function init() {
  try {
    rows = await load();
    if (!rows.length) { $("mb-caption").textContent = "No ride data in monthly_bike_type.json."; return; }
    computeStats();
    renderKpis();
    // grow the bars in when the card scrolls into view
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) { io.disconnect(); build(true); }
    }, { threshold: 0.25 });
    io.observe(card);
    renderCaption();
  } catch (e) {
    console.error(e);
    $("mb-caption").textContent = `Could not load monthly data: ${e.message}`;
  }
  let t;
  window.addEventListener("resize", () => { clearTimeout(t); t = setTimeout(() => { build(); select(state.selected); }, 150); });
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => { build(); select(state.selected); });
})();
