import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";
import * as d3 from "https://cdn.jsdelivr.net/npm/d3@7/+esm";
// ?v=<hash> from index.html (see scripts/version-assets.mjs), passed on so config.js is never stale
const V = new URL(import.meta.url).search;
const { SUPABASE_URL, SUPABASE_ANON_KEY } = await import(`./config.js${V}`);

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const fmtInt = d3.format(",.0f");
const fmtSigned = (v) => (v >= 0 ? "+" : "−") + fmtInt(Math.abs(v));
const fmtDay = d3.timeFormat("%b %d");
const fmtLong = d3.timeFormat("%a, %b %d, %Y");
const parseISO = d3.timeParse("%Y-%m-%d");

const state = {
  station: null,       // null = all stations
  start: null,         // ISO date — first day plotted
  end: null,           // ISO date — last day plotted
  bike: "both",
  ymetric: "trips",    // "trips" | "duration"  (what the y axis measures)
  xvar: "temp",        // "temp" | "rain"  (what the x axis shows)        // "both" | "electric" | "classic"  (what the y axis counts)
  raw: [],             // rows from Supabase for the current station
  rows: [],            // analysed rows for the current date range
  model: null,
  focus: null,         // ISO date string
  showAll: false,
};
const cache = new Map(); // station -> raw rows

// ---------------------------------------------------------------- Supabase
const configured = !SUPABASE_URL.includes("YOUR-PROJECT") && !SUPABASE_ANON_KEY.includes("YOUR-");
const sb = configured ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;

// PostgREST caps responses (1000 rows by default) — page through.
async function rpcAll(fn, args = {}) {
  const out = [];
  const page = 1000;
  for (let from = 0; ; from += page) {
    const { data, error } = await sb.rpc(fn, args).range(from, from + page - 1);
    if (error) throw error;
    out.push(...data);
    if (data.length < page) break;
  }
  return out;
}

async function loadRidership(station) {
  const key = station ?? "__all__";
  if (!cache.has(key)) {
    const rows = await rpcAll("get_daily_ridership", { p_station: station });
    cache.set(key, rows.map((r) => ({
      ...r,
      date: parseISO(r.day),
      total: +r.trips,
      electric: r.electric_trips == null ? null : +r.electric_trips,
      classic: r.classic_trips == null ? null : +r.classic_trips,
      dur: { both: r.avg_min == null ? null : +r.avg_min,
             electric: r.avg_min_electric == null ? null : +r.avg_min_electric,
             classic: r.avg_min_classic == null ? null : +r.avg_min_classic },
      tavg_f: r.tavg_f == null ? null : +r.tavg_f,
      precip_in: r.precip_in == null ? 0 : +r.precip_in,
      snowfall_in: r.snowfall_in == null ? 0 : +r.snowfall_in,
    })));
  }
  return cache.get(key);
}

// ---------------------------------------------------------------- Huber regression
// Iteratively reweighted least squares with Huber weights (epsilon = 1.35,
// same default as sklearn.linear_model.HuberRegressor), robust scale = MAD/0.6745.
function wls(x, y, w) {
  let sw = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (let i = 0; i < x.length; i++) {
    sw += w[i]; sx += w[i] * x[i]; sy += w[i] * y[i];
    sxx += w[i] * x[i] * x[i]; sxy += w[i] * x[i] * y[i];
  }
  const den = sw * sxx - sx * sx;
  const slope = den === 0 ? 0 : (sw * sxy - sx * sy) / den;
  return [(sy - slope * sx) / sw, slope];
}

function huberFit(x, y, eps = 1.35, maxIter = 200) {
  let [a, b] = wls(x, y, x.map(() => 1));
  for (let k = 0; k < maxIter; k++) {
    const r = y.map((yi, i) => yi - (a + b * x[i]));
    const s = (d3.median(r, Math.abs) / 0.6745) || 1;
    const w = r.map((ri) => { const u = Math.abs(ri) / s; return u <= eps ? 1 : eps / u; });
    const [na, nb] = wls(x, y, w);
    const done = Math.abs(na - a) + Math.abs(nb - b) < 1e-8;
    a = na; b = nb;
    if (done) break;
  }
  return { intercept: a, slope: b, predict: (t) => a + b * t };
}

const BIKES = {
  both: { label: "All bikes", axis: "Trips per day (e-bike + classic)" },
  electric: { label: "E-bike", axis: "E-bike trips per day" },
  classic: { label: "Classic bike", axis: "Classic bike trips per day" },
};
const pickTrips = (d, bike) => (bike === "both" ? d.total : d[bike]);

const fmtMin = (v) => `${v.toFixed(1)} min`;
const YMETRICS = {
  trips: { label: "Trips", title: "daily trips", noun: "trips", get: pickTrips, fmt: fmtInt, signed: fmtSigned,
           tick: d3.format("~s"), fromZero: true },
  duration: { label: "Avg ride time", title: "average ride time", noun: "ride time", get: (d, bike) => d.dur?.[bike] ?? null,
              fmt: fmtMin, signed: (v) => `${v >= 0 ? "+" : "−"}${fmtMin(Math.abs(v))}`, tick: (v) => `${v} min`, fromZero: false },
};

const XVARS = {
  temp: { get: (d) => d.tavg_f, title: "Average daily temperature (°F)", tick: (v) => `${v}°`,
          at: (v) => `${v.toFixed(1)}°F`, unit: "+1 °F", noun: "temperature" },
  rain: { get: (d) => d.precip_in, title: "Precipitation (inches)", tick: (v) => `${v}"`,
          at: (v) => `${v.toFixed(2)} in rain`, unit: "+1 in of rain", noun: "rainfall" },
};

// Note: `trips` holds the y value — trip count or average ride time, per `ymetric`.
function analyse(raw, start, end, bike = "both", xvar = "temp", ymetric = "trips") {
  const rows = raw
    .map((d) => ({ ...d, trips: YMETRICS[ymetric].get(d, bike), xv: XVARS[xvar].get(d) }))
    .filter((d) => d.xv != null && d.trips != null && (!start || d.day >= start) && (!end || d.day <= end));
  if (rows.length < 3) return { rows, model: null, sd: 0 };
  const model = huberFit(rows.map((d) => d.xv), rows.map((d) => d.trips));
  rows.forEach((d) => { d.expected = model.predict(d.xv); d.residual = d.trips - d.expected; });
  const sd = d3.deviation(rows, (d) => d.residual) * Math.sqrt((rows.length - 1) / rows.length); // population sd, like np.std
  rows.forEach((d) => { d.isOutlier = Math.abs(d.residual) > 1.96 * sd; });
  return { rows, model, sd };
}

// ---------------------------------------------------------------- Special events
// Hovering any day inside a window shows the GIF as the tooltip background.
// Outliers inside a window are always date-labelled.
// Edit from/to (MM-DD) to change a window; replace the file in assets/ to change a GIF.
const EVENTS = [
  { id: "sakura", name: "National Cherry Blossom Festival", icon: "🌸", gif: `assets/sakura.gif${V}`,
    from: "03-20", to: "04-13" },
  { id: "christmas", name: "Christmas holidays", icon: "🎄", gif: `assets/christmas.gif${V}`,
    from: "12-20", to: "12-31" },
];
EVENTS.forEach((ev) => { new Image().src = ev.gif; }); // preload so hover is instant


function tagEvents(rows) {
  for (const d of rows) {
    const md = d.day.slice(5);
    d.event = EVENTS.find((ev) => md >= ev.from && md <= ev.to) ?? null;
  }
}

// ---------------------------------------------------------------- Render
const css = (name) => getComputedStyle(document.querySelector(".viz-root")).getPropertyValue(name).trim();

function renderChart() {
  const host = $("chart");
  host.innerHTML = "";
  $("tooltip").hidden = true; // re-shown below if a day is pinned
  const { rows, model } = state;
  if (!rows.length || !model) return;
  if (host.clientWidth === 0) return; // tab hidden; drawn when the tab is shown (resize event)

  const W = host.clientWidth, H = host.clientHeight;
  const m = { top: 16, right: 24, bottom: 48, left: state.ymetric === "duration" ? 56 : 44 };
  const svg = d3.select(host).append("svg").attr("width", W).attr("height", H)
    .attr("role", "img")
    .attr("aria-label", `Scatter plot of ${YMETRICS[state.ymetric].title} versus ${XVARS[state.xvar].noun}, ${rows.length} days`);

  const xv = XVARS[state.xvar];
  const rain = state.xvar === "rain";
  // rain is heavily skewed toward 0, so a square-root scale spreads the wet days out
  const x = (rain ? d3.scaleSqrt().domain([0, d3.max(rows, (d) => d.xv) || 1]) : d3.scaleLinear().domain(d3.extent(rows, (d) => d.xv)))
    .nice().range([m.left, W - m.right]);
  const ym = YMETRICS[state.ymetric];
  const [yLo, yHi] = d3.extent(rows, (d) => d.trips);
  const y = d3.scaleLinear().domain(ym.fromZero ? [0, yHi * 1.05] : [Math.max(0, yLo - (yHi - yLo) * 0.08), yHi + (yHi - yLo) * 0.08])
    .nice().range([H - m.bottom, m.top]);
  const pMax = Math.max(0.1, d3.max(rows, (d) => d.precip_in));
  const ramp = d3.scaleSequentialSqrt([0, pMax], d3.interpolateRgb(css("--ramp-lo"), css("--ramp-hi")));
  // when rain is already on the x axis, colouring by rain again adds nothing
  const color = rain ? () => css("--ramp-mid") : ramp;
  document.querySelector(".lg.precip").hidden = rain;
  $("ramp-max").textContent = `0 – ${pMax.toFixed(2)}`;

  // grid + axes
  svg.append("g").attr("class", "grid").attr("transform", `translate(${m.left},0)`)
    .call(d3.axisLeft(y).ticks(6).tickSize(-(W - m.left - m.right)).tickFormat(""));
  svg.append("g").attr("class", "axis").attr("transform", `translate(0,${H - m.bottom})`)
    .call(d3.axisBottom(x).ticks(8).tickFormat(xv.tick));
  svg.append("g").attr("class", "axis").attr("transform", `translate(${m.left},0)`)
    .call(d3.axisLeft(y).ticks(6).tickFormat(ym.tick));

  // trend
  const [x0, x1] = x.domain();
  const clipId = "plot-clip";
  svg.append("clipPath").attr("id", clipId).append("rect")
    .attr("x", m.left).attr("y", m.top).attr("width", W - m.left - m.right).attr("height", H - m.top - m.bottom);
  svg.append("path").attr("class", "trend").attr("clip-path", `url(#${clipId})`)
    .attr("d", d3.line()(d3.range(0, 1.0001, 0.02).map((t) => x0 + t * (x1 - x0)).map((v) => [x(v), y(model.predict(v))])));

  // points
  const normal = rows.filter((d) => !d.isOutlier);
  const outliers = rows.filter((d) => d.isOutlier);
  svg.append("g").selectAll("circle").data(normal).join("circle")
    .attr("class", "dot").attr("r", 5).attr("cx", (d) => x(d.xv)).attr("cy", (d) => y(d.trips))
    .attr("fill", (d) => color(d.precip_in)).attr("fill-opacity", 0.85);
  svg.append("g").selectAll("path").data(outliers).join("path")
    .attr("class", "outlier").attr("d", d3.symbol(d3.symbolDiamond, 120))
    .attr("transform", (d) => `translate(${x(d.xv)},${y(d.trips)})`);

  // event days: label the outliers inside each window
  const eventDays = rows.filter((d) => d.event);
  svg.append("g").selectAll("text").data(eventDays.filter((d) => d.isOutlier)).join("text")
    .attr("class", "out-label event-label")
    .attr("x", (d) => x(d.xv) + (x(d.xv) > W - 120 ? -12 : 12)).attr("y", (d) => y(d.trips) - 8)
    .attr("text-anchor", (d) => (x(d.xv) > W - 120 ? "end" : "start"))
    .text((d) => fmtDay(d.date));

  // other outlier labels (skip if too many to stay legible)
  if (outliers.length <= 25) {
    svg.append("g").selectAll("text").data(outliers.filter((d) => !d.event)).join("text")
      .attr("class", "out-label")
      .attr("x", (d) => x(d.xv) + 8).attr("y", (d) => y(d.trips) - 6)
      .attr("text-anchor", (d) => (x(d.xv) > W - 80 ? "end" : "start"))
      .attr("dx", (d) => (x(d.xv) > W - 80 ? -16 : 0))
      .text((d) => fmtDay(d.date));
  }

  // focus ring for the selected date
  const focused = rows.find((d) => d.day === state.focus);
  if (focused) {
    svg.append("circle").attr("class", "focus-ring").attr("r", 12)
      .attr("cx", x(focused.xv)).attr("cy", y(focused.trips));
  }

  // hover layer: nearest point within 30px (hit target bigger than the mark)
  const pts = rows.map((d) => [x(d.xv), y(d.trips)]);
  const delaunay = d3.Delaunay.from(pts);
  const ring = svg.append("circle").attr("class", "hover-ring").attr("r", 9).style("display", "none");
  const tip = $("tooltip");
  svg.append("rect").attr("x", m.left).attr("y", m.top)
    .attr("width", W - m.left - m.right).attr("height", H - m.top - m.bottom)
    .attr("fill", "transparent")
    .on("pointermove", (ev) => {
      const [mx, my] = d3.pointer(ev);
      const i = delaunay.find(mx, my);
      if (i == null || Math.hypot(pts[i][0] - mx, pts[i][1] - my) > 30) return hideTip();
      ring.style("display", null).attr("cx", pts[i][0]).attr("cy", pts[i][1]);
      showTip(rows[i], pts[i]);
    })
    .on("pointerleave", () => { hideTip(); if (focused) showTip(focused, [x(focused.xv), y(focused.trips)]); })
    .on("click", (ev) => {
      const [mx, my] = d3.pointer(ev);
      const i = delaunay.find(mx, my);
      if (i != null && Math.hypot(pts[i][0] - mx, pts[i][1] - my) <= 30) setFocus(rows[i].day);
      else clearFocus(); // empty part of the plot
    });

  function setBg(ev) {
    tip.classList.toggle("has-gif", !!ev);
    tip.style.backgroundImage = ev
      ? `linear-gradient(color-mix(in srgb, var(--surface-1) 55%, transparent), color-mix(in srgb, var(--surface-1) 55%, transparent)), url("${ev.gif}")`
      : "";
  }
  function hideTip() { ring.style("display", "none"); tip.hidden = true; setBg(null); }
  function showTip(d, [px, py]) {
    setBg(d.event);
    tip.innerHTML = `
      <div class="tt-title">${fmtLong(d.date)}</div>
      <div class="row"><span>${state.bike === "both" ? ym.label : `${BIKES[state.bike].label} ${ym.label.toLowerCase()}`}</span><span>${ym.fmt(d.trips)}</span></div>
      ${state.bike === "both" && d.electric != null ? (state.ymetric === "trips"
        ? `<div class="row"><span>· E-bike / classic</span><span>${fmtInt(d.electric)} / ${fmtInt(d.classic)}</span></div>`
        : d.dur?.electric != null ? `<div class="row"><span>· E-bike / classic</span><span>${d.dur.electric.toFixed(1)} / ${d.dur.classic?.toFixed(1) ?? "–"} min</span></div>` : "") : ""}
      <div class="row"><span>Expected at ${XVARS[state.xvar].at(d.xv)}</span><span>${ym.fmt(d.expected)}</span></div>
      <div class="row"><span>Difference</span><span>${ym.signed(d.residual)}</span></div>
      <div class="row"><span>Precipitation</span><span>${d.precip_in.toFixed(2)} in</span></div>
      ${d.snowfall_in > 0 ? `<div class="row"><span>Snowfall</span><span>${d.snowfall_in.toFixed(1)} in</span></div>` : ""}
      ${d.tmax_f != null ? `<div class="row"><span>High / low</span><span>${d.tmax_f}° / ${d.tmin_f}°</span></div>` : ""}
      ${d.isOutlier ? `<div class="tag">◆ Outlier — ${d.residual > 0 ? "far above" : "far below"} expected</div>` : ""}
      ${d.event ? `<div class="tag">${d.event.icon} ${d.event.name}</div>` : ""}`;
    tip.hidden = false;
    const card = host.closest(".card").getBoundingClientRect();
    const hr = host.getBoundingClientRect();
    const left = hr.left - card.left + px, top = hr.top - card.top + py;
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    tip.style.left = `${left + 16 + tw > card.width ? left - tw - 16 : left + 16}px`;
    tip.style.top = `${Math.max(8, top - th - 12)}px`;
  }
  if (focused) showTip(focused, [x(focused.xv), y(focused.trips)]);
}

function renderTiles() {
  const { rows, model } = state;
  const outs = rows.filter((d) => d.isOutlier);
  const tiles = [
    ["Days analysed", fmtInt(rows.length)],
    state.ymetric === "trips"
      ? ["Average trips per day", rows.length ? fmtInt(d3.mean(rows, (d) => d.trips)) : "–"]
      : ["Average ride time", rows.length ? fmtMin(d3.mean(rows, (d) => d.trips)) : "–"],
    state.ymetric === "trips"
      ? [`Change in trips per ${XVARS[state.xvar].unit}`, model ? (Math.abs(model.slope) >= 100 ? fmtSigned(model.slope) : `${model.slope >= 0 ? "+" : "−"}${Math.abs(model.slope).toFixed(1)}`) : "–"]
      : [`Change in ride time per ${XVARS[state.xvar].unit}`, model ? `${model.slope >= 0 ? "+" : "−"}${Math.abs(model.slope).toFixed(2)} min` : "–"],
    ["Outlier days", `${outs.length} (${outs.filter((d) => d.residual > 0).length} high · ${outs.filter((d) => d.residual < 0).length} low)`],
  ];
  $("tiles").innerHTML = tiles.map(([l, v]) => `<div class="tile"><div class="label">${l}</div><div class="value">${v}</div></div>`).join("");
}

function renderTable() {
  const ym = YMETRICS[state.ymetric];
  const rows = state.showAll ? state.rows : state.rows.filter((d) => d.isOutlier);
  $("table-title").textContent = state.showAll ? `All days (${rows.length})` : `Outlier days (${rows.length})`;
  const sorted = state.showAll ? rows : [...rows].sort((a, b) => a.residual - b.residual);
  $("table").querySelector("tbody").innerHTML = sorted.map((d) => `
    <tr data-day="${d.day}" class="${d.isOutlier ? "is-outlier" : ""} ${d.day === state.focus ? "is-focus" : ""}">
      <td>${fmtLong(d.date)}${d.event ? ` ${d.event.icon}` : ""}</td><td class="num">${d.tavg_f == null ? "–" : d.tavg_f.toFixed(1)}</td>
      <td class="num">${d.precip_in.toFixed(2)}</td><td class="num">${d.snowfall_in.toFixed(1)}</td>
      <td class="num">${ym.fmt(d.trips)}</td><td class="num">${ym.fmt(d.expected)}</td>
      <td class="num">${ym.signed(d.residual)}</td>
    </tr>`).join("") || `<tr><td colspan="7">No rows.</td></tr>`;
}

function renderChips() {
  const chips = [];
  if (state.focus) chips.push(`<span class="chip">Date: <b>${state.focus}</b><button type="button" data-clear="focus" aria-label="Clear date">×</button></span>`);
  $("chips").innerHTML = chips.join("");
}

function renderAll() {
  const span = state.start && state.end ? `${fmtLong(parseISO(state.start))} – ${fmtLong(parseISO(state.end))}` : "";
  const xn = XVARS[state.xvar].noun;
  const ym = YMETRICS[state.ymetric];
  $("th-y").textContent = ym.label;
  $("page-title").textContent = `Capital Bikeshare ${ym.title} vs. ${state.xvar === "temp" ? "average temperature" : "rainfall"} in D.C.`;
  $("trend-label").textContent = `Expected ${ym.noun} for that ${xn} (robust fit)`;
  $("subtitle").textContent = `All stations · ${BIKES[state.bike].label} · ${span} · each dot is one day`;
  renderChips(); renderTiles(); renderChart(); renderTable();
}

// ---------------------------------------------------------------- State changes
function msg(text, isError = false) { $("message").textContent = text; $("message").classList.toggle("error", isError); }

// Date range: defaults to the latest calendar year in the data.
function initRange(raw) {
  if (!raw.length) return;
  const lo = raw[0].day, hi = raw.at(-1).day;
  for (const id of ["start", "end"]) { $(id).min = lo; $(id).max = hi; }
  if (!state.start || state.start < lo || state.start > hi) state.start = hi.slice(0, 4) + "-01-01" < lo ? lo : hi.slice(0, 4) + "-01-01";
  if (!state.end || state.end > hi || state.end < lo) state.end = hi;
  $("start").value = state.start; $("end").value = state.end;
}

function setRange(start, end) {
  if (start && end && start > end) [start, end] = [end, start];
  state.start = start; state.end = end;
  $("start").value = start; $("end").value = end;
  if (state.focus && (state.focus < start || state.focus > end)) state.focus = null;
  recompute(); renderAll();
}

function recompute() {
  const { rows, model } = analyse(state.raw, state.start, state.end, state.bike, state.xvar, state.ymetric);
  if (model) tagEvents(rows);
  state.rows = rows; state.model = model;
}

async function setStation(station) {
  msg("Loading…");
  try {
    state.raw = await loadRidership(station);
    state.station = station;
    initRange(state.raw);
    const hasBikeType = state.raw.some((d) => d.electric != null);
    const hasDuration = state.raw.some((d) => d.dur?.both != null);
    $("ymetric").querySelector('option[value="duration"]').disabled = !hasDuration;
    if (!hasDuration) { state.ymetric = "trips"; $("ymetric").value = "trips"; }
    $("bike").disabled = !hasBikeType;
    if (!hasBikeType) state.bike = "both";
    recompute();
    msg(!state.rows.length ? "No days with both trips and weather for this selection."
      : !hasBikeType || !hasDuration ? "Bike-type and ride-time options need the updated supabase/setup.sql — re-run it in the Supabase SQL Editor." : "");
    renderAll();
  } catch (e) {
    console.error(e);
    msg(`Could not load data: ${e.message}`, true);
  }
}

function setFocus(day) {
  state.focus = day;
  renderAll();
  document.querySelector(`tr[data-day="${day}"]`)?.scrollIntoView({ block: "nearest" });
}

// ---------------------------------------------------------------- Wire up
$("range-form").addEventListener("change", () => setRange($("start").value || $("start").min, $("end").value || $("end").max));
$("range-reset").addEventListener("click", () => { state.start = state.end = null; initRange(state.raw); setRange(state.start, state.end); });
$("ymetric").addEventListener("change", (e) => {
  state.ymetric = e.target.value;
  recompute(); renderAll();
});
$("xvar").addEventListener("change", (e) => {
  state.xvar = e.target.value;
  recompute(); renderAll();
});
$("bike").addEventListener("change", (e) => {
  state.bike = e.target.value;
  recompute(); renderAll();
});
$("show-all").addEventListener("change", (e) => { state.showAll = e.target.checked; renderTable(); });
$("chips").addEventListener("click", (e) => {
  const which = e.target.dataset?.clear;
  if (which === "focus") { state.focus = null; renderAll(); }
});
// A pinned day's info box closes on any click outside it (or Esc), not only via the chip's ×.
function clearFocus() { if (state.focus) { state.focus = null; renderAll(); } }
document.addEventListener("click", (e) => {
  // clicks that re-render (a dot, a table row) detach their target: those were inside, not outside
  if (!e.target.isConnected) return;
  // the plot handles its own clicks; table rows pin a day; form controls shouldn't unpin
  if (e.target.closest("#chart, tr[data-day], #chips, select, input, label")) return;
  clearFocus();
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape") clearFocus(); });
$("table").addEventListener("click", (e) => {
  const tr = e.target.closest("tr[data-day]");
  if (tr) { setFocus(tr.dataset.day); $("chart").scrollIntoView({ behavior: "smooth", block: "center" }); }
});
let resizeTimer;
window.addEventListener("resize", () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(renderChart, 150); });
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", renderChart);

(async function init() {
  if (!configured) {
    msg("Set SUPABASE_URL and SUPABASE_ANON_KEY in config.js to load data.", true);
    $("subtitle").textContent = "Not connected to Supabase yet.";
    return;
  }
  await setStation(null);
})();
