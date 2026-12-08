// ============================================================================
// Story tab — the authored opening of the site (Final Project: "An authored story").
// Hero + three short steps (each a small D3 preview of the chart it links to), then About the data and Takeaways.
// Every number is computed from get_daily_ridership() in Supabase, the same data
// the scatter plot uses, so the story always matches the charts.
// ============================================================================
import * as d3 from "https://cdn.jsdelivr.net/npm/d3@7/+esm";
import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";

const V = new URL(import.meta.url).search;
const { SUPABASE_URL, SUPABASE_ANON_KEY } = await import(`./config.js${V}`);

const root = document.getElementById("story-root");
const fmtInt = d3.format(",.0f");
const fmtPctSigned = (v) => (v >= 0 ? "+" : "−") + Math.abs(v * 100).toFixed(0) + "%";
const fmtDay = d3.timeFormat("%b %-d");
const parseISO = d3.timeParse("%Y-%m-%d");

const BANDS = [
  { lo: -Infinity, hi: 40, label: "< 40°F" },
  { lo: 40, hi: 50, label: "40–49°F" },
  { lo: 50, hi: 60, label: "50–59°F" },
  { lo: 60, hi: 70, label: "60–69°F" },
  { lo: 70, hi: 80, label: "70–79°F" },
  { lo: 80, hi: Infinity, label: "≥ 80°F" },
];
// Known calendar events for the unusual days (checked against the 2025 calendar)
const EVENTS = {
  "2025-01-06": "Snowstorm",
  "2025-11-27": "Thanksgiving",
  "2025-12-24": "Christmas Eve",
  "2025-12-25": "Christmas Day",
  "2025-12-26": "Holiday week",
  "2025-12-27": "Holiday week",
  "2025-12-28": "Holiday week",
};
const BLOSSOM = [parseISO("2025-03-20"), parseISO("2025-04-13")]; // National Cherry Blossom Festival 2025 ran Mar 20 – Apr 13 (peak bloom Mar 28)

// ---------------------------------------------------------------- Data
async function loadDays() {
  const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.rpc("get_daily_ridership", { p_station: null }).range(from, from + 999);
    if (error) throw error;
    out.push(...data);
    if (data.length < 1000) break;
  }
  return out
    .map((r) => ({
      day: r.day, date: parseISO(r.day),
      trips: +r.trips, electric: +r.electric_trips, classic: +r.classic_trips,
      tavg: r.tavg_f == null ? null : +r.tavg_f,
      precip: r.precip_in == null ? 0 : +r.precip_in,
      snow: r.snowfall_in == null ? 0 : +r.snowfall_in,
    }))
    .filter((d) => d.tavg != null);
}

// Huber robust regression (same method as the scatter plot's trend line)
function huberFit(x, y, eps = 1.35) {
  const wls = (w) => {
    let sw = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
    x.forEach((xi, i) => { sw += w[i]; sx += w[i] * xi; sy += w[i] * y[i]; sxx += w[i] * xi * xi; sxy += w[i] * xi * y[i]; });
    const b = (sw * sxy - sx * sy) / (sw * sxx - sx * sx);
    return [(sy - b * sx) / sw, b];
  };
  let [a, b] = wls(x.map(() => 1));
  for (let k = 0; k < 200; k++) {
    const r = y.map((yi, i) => yi - (a + b * x[i]));
    const s = (d3.median(r, Math.abs) / 0.6745) || 1;
    const [na, nb] = wls(r.map((ri) => (Math.abs(ri) / s <= eps ? 1 : eps / (Math.abs(ri) / s))));
    const done = Math.abs(na - a) + Math.abs(nb - b) < 1e-8;
    a = na; b = nb;
    if (done) break;
  }
  return { a, b, predict: (t) => a + b * t };
}

function analyse(days) {
  const fit = huberFit(days.map((d) => d.tavg), days.map((d) => d.trips));
  days.forEach((d) => { d.expected = fit.predict(d.tavg); d.residual = d.trips - d.expected; });
  const sd = d3.deviation(days, (d) => d.residual) * Math.sqrt((days.length - 1) / days.length);
  days.forEach((d) => { d.outlier = Math.abs(d.residual) > 1.96 * sd; });

  const bands = BANDS.map((b) => {
    const ds = days.filter((d) => d.tavg >= b.lo && d.tavg < b.hi);
    const trips = d3.sum(ds, (d) => d.trips);
    const ebikes = d3.sum(ds, (d) => d.electric);
    return { ...b, days: ds.length, avg: ds.length ? trips / ds.length : 0, share: trips ? ebikes / trips : 0, eAvg: ds.length ? ebikes / ds.length : 0 };
  });

  const relGap = (ds) => d3.sum(ds, (d) => d.residual) / d3.sum(ds, (d) => d.expected);
  // precipitation groups follow our Project 2 report: dry = 0 in, light = up to 0.10 in, wetter = more than 0.10 in
  const weather = [
    { key: "Dry", sub: "0 in", ds: days.filter((d) => d.precip === 0) },
    { key: "Light", sub: "0.01–0.10 in", ds: days.filter((d) => d.precip > 0 && d.precip <= 0.1) },
    { key: "Wetter", sub: "more than 0.10 in", ds: days.filter((d) => d.precip > 0.1) },
  ].map((w) => ({ ...w, days: w.ds.length, gap: relGap(w.ds), avg: d3.mean(w.ds, (d) => d.trips) }));
  const dryAvg = weather[0].avg;
  weather.forEach((w) => { w.vsDry = w.avg / dryAvg - 1; });

  const outliers = days.filter((d) => d.outlier);
  outliers.forEach((d) => {
    const wet = d.precip > 0.1 || d.snow > 0;
    d.reason = EVENTS[d.day]
      || (d.residual > 0 && d.date >= BLOSSOM[0] && d.date <= BLOSSOM[1] ? "Cherry Blossom Festival" : null)
      || (wet ? (d.snow > 0 ? `Snow (${d.snow} in)` : `Rain (${d.precip.toFixed(2)} in)`) : "No weather cause");
    d.wet = wet;
  });
  const lows = outliers.filter((d) => d.residual < 0);
  const highs = outliers.filter((d) => d.residual > 0);

  const total = d3.sum(days, (d) => d.trips);
  return {
    days, fit, bands, weather, outliers, lows, highs,
    lowsWet: lows.filter((d) => d.wet).length,
    meanTrips: total / days.length,
    eShare: d3.sum(days, (d) => d.electric) / total,
    weekday: d3.mean(days.filter((d) => d.date.getDay() % 6 !== 0), (d) => d.trips),
    weekend: d3.mean(days.filter((d) => d.date.getDay() % 6 === 0), (d) => d.trips),
    nDays: days.length,
  };
}

// ---------------------------------------------------------------- Small D3 views
const css = (name) => getComputedStyle(root).getPropertyValue(name).trim();
const M = { top: 22, right: 16, bottom: 46, left: 58 };

function frame(host, ariaLabel) {
  host.innerHTML = "";
  const W = host.clientWidth, H = host.clientHeight;
  if (!W) return null;
  const svg = d3.select(host).append("svg").attr("width", W).attr("height", H).attr("role", "img").attr("aria-label", ariaLabel);
  return { svg, W, H };
}
function axisTitles(svg, W, H, xt, yt) {
  if (xt) svg.append("text").attr("class", "st-axis-title").attr("x", (M.left + W - M.right) / 2).attr("y", H - 6).attr("text-anchor", "middle").text(xt);
  if (yt) svg.append("text").attr("class", "st-axis-title").attr("transform", "rotate(-90)").attr("x", -(M.top + H - M.bottom) / 2).attr("y", 13).attr("text-anchor", "middle").text(yt);
}

// Step 01 — a small preview of the scatter plot: every day, colored by rain/snow, with the trend line
const wetKey = (d) => (d.precip > 0.1 ? "heavy" : d.precip > 0 ? "light" : "dry");   // same groups as the report
function chartScatter(host, A) {
  const f = frame(host, `Scatter plot of every day in 2025: trips per day rise with temperature, about ${fmtInt(A.fit.b)} more trips for each degree. Days with more rain sit lower.`); if (!f) return;
  const { svg, W, H } = f;
  const fill = { dry: css("--st-sun"), light: css("--st-rain1"), heavy: css("--st-rain2"), snow: css("--st-snow") };
  const x = d3.scaleLinear().domain(d3.extent(A.days, (d) => d.tavg)).nice().range([M.left, W - M.right]);
  const y = d3.scaleLinear().domain([0, d3.max(A.days, (d) => d.trips) * 1.05]).nice().range([H - M.bottom, M.top]);
  svg.append("g").attr("class", "st-grid").attr("transform", `translate(${M.left},0)`).call(d3.axisLeft(y).ticks(4).tickSize(-(W - M.left - M.right)).tickFormat(""));
  svg.append("g").attr("class", "st-axis").attr("transform", `translate(0,${H - M.bottom})`).call(d3.axisBottom(x).ticks(6).tickSize(0).tickPadding(8).tickFormat((v) => `${v}°`)).select(".domain").remove();
  svg.append("g").attr("class", "st-axis").attr("transform", `translate(${M.left},0)`).call(d3.axisLeft(y).ticks(4).tickSize(0).tickPadding(6).tickFormat(d3.format(","))).select(".domain").remove();
  // draw dry days first so the rainy ones sit on top
  const order = { dry: 0, light: 1, heavy: 2 };
  svg.append("g").selectAll("circle").data([...A.days].sort((a, b) => order[wetKey(a)] - order[wetKey(b)])).join("circle")
    // size is a second channel next to colour: dry < light < wetter
    .attr("class", "st-pt").attr("r", (d) => ({ dry: 2.4, light: 3, heavy: 4 })[wetKey(d)])
    .attr("cx", (d) => x(d.tavg)).attr("cy", (d) => y(d.trips)).attr("fill", (d) => fill[wetKey(d)])
    .attr("fill-opacity", (d) => (wetKey(d) === "dry" ? 0.7 : 1))
    .append("title").text((d) => `${fmtDay(d.date)}: ${fmtInt(d.trips)} trips, ${Math.round(d.tavg)}°F, ${d.precip > 0 ? `${d.precip.toFixed(2)} in rain` : "dry"}${d.snow > 0 ? `, ${d.snow} in snow` : ""}`);
  const [x0, x1] = x.domain();
  svg.append("line").attr("class", "st-trend").attr("x1", x(x0)).attr("x2", x(x1)).attr("y1", y(A.fit.predict(x0))).attr("y2", y(A.fit.predict(x1)));
  // ring the unusual days and name the two most extreme ones
  svg.append("g").selectAll("circle").data(A.outliers).join("circle").attr("class", "st-ring")
    .attr("r", 5.5).attr("cx", (d) => x(d.tavg)).attr("cy", (d) => y(d.trips));
  const lo = d3.least(A.lows, (d) => d.residual), hi = d3.greatest(A.highs, (d) => d.residual);
  [[lo, 14], [hi, -9]].forEach(([d, dy]) => d && svg.append("text").attr("class", "st-note")
    .attr("x", x(d.tavg)).attr("y", y(d.trips) + dy).attr("text-anchor", x(d.tavg) > W / 2 ? "end" : "start")
    .text(EVENTS[d.day] || (d.reason === "Cherry Blossom Festival" ? "Cherry Blossom Festival" : fmtDay(d.date))));
  axisTitles(svg, W, H, "Daily average temperature (°F)", "Trips per day");
}

// Step 02 — a small preview of the monthly bar chart
function chartMonthly(host, A) {
  const f = frame(host, `Stacked bar chart of average trips per day each month in 2025, split into e-bike and classic bike. E-bikes carry ${(A.eShare * 100).toFixed(0)}% of trips.`); if (!f) return;
  const { svg, W, H } = f;
  const data = d3.range(12).map((m) => {
    const ds = A.days.filter((d) => d.date.getMonth() === m);
    return { m, label: d3.timeFormat("%b")(new Date(2025, m, 1)), electric: d3.mean(ds, (d) => d.electric), classic: d3.mean(ds, (d) => d.classic) };
  });
  const x = d3.scaleBand().domain(data.map((d) => d.label)).range([M.left, W - M.right]).padding(0.25);
  const y = d3.scaleLinear().domain([0, d3.max(data, (d) => d.electric + d.classic) * 1.05]).nice().range([H - M.bottom, M.top]);
  svg.append("g").attr("class", "st-grid").attr("transform", `translate(${M.left},0)`).call(d3.axisLeft(y).ticks(4).tickSize(-(W - M.left - M.right)).tickFormat(""));
  svg.append("g").attr("class", "st-axis").attr("transform", `translate(0,${H - M.bottom})`).call(d3.axisBottom(x).tickSize(0).tickPadding(8)).select(".domain").remove();
  svg.append("g").attr("class", "st-axis").attr("transform", `translate(${M.left},0)`).call(d3.axisLeft(y).ticks(4).tickSize(0).tickPadding(6).tickFormat(d3.format(","))).select(".domain").remove();
  svg.selectAll(".st-bar-e").data(data).join("rect").attr("class", "st-bar-e").attr("fill", css("--st-ebike"))
    .attr("x", (d) => x(d.label)).attr("width", x.bandwidth()).attr("y", (d) => y(d.electric)).attr("height", (d) => y(0) - y(d.electric))
    .append("title").text((d) => `${d.label}: ${fmtInt(d.electric)} e-bike trips per day`);
  svg.selectAll(".st-bar-c").data(data).join("rect").attr("class", "st-bar-c").attr("fill", css("--st-classic"))
    .attr("x", (d) => x(d.label)).attr("width", x.bandwidth()).attr("y", (d) => y(d.electric + d.classic)).attr("height", (d) => y(d.electric) - y(d.electric + d.classic))
    .append("title").text((d) => `${d.label}: ${fmtInt(d.classic)} classic trips per day`);
  axisTitles(svg, W, H, "Month (2025)", "Avg trips per day");
}

// ---------------------------------------------------------------- Page
// recolour the trip map's orange (#cd7335, "more starts") to step 03's cream, both in the Story
// preview and in the Trip map tab. The trip-map files are not edited: a style is added to each
// same-origin iframe from here. In dark mode the iframes are inverted (story.css / theme.css), so
// the marker layer gets the inverse filter and text gets a pre-inverted colour.
const MAP_CSS = `
  [fill="#cd7335"]{fill:#d9a86a} [stroke="#cd7335"]{stroke:#d9a86a}
  /* only the net-outflow (negative, #cd7335) numbers and bars turn cream; net inflow stays purple */
  .rank-bar i[style*="#cd7335"], .flow-key.outflow{background:#d9a86a!important}
  .station-count[style*="#cd7335"]{color:#a87a3e!important;border-top-color:#d9a86a!important}
  /* "over time" bars follow the map: starts cream, returns purple */
  rect.timeline-bar[fill="rgb(102, 80, 209)"]{fill:#d9a86a} rect.timeline-bar[fill="rgb(35, 139, 145)"]{fill:#6650d1}
  .timeline-key.starts{background:#d9a86a!important} .timeline-key.returns{background:#6650d1!important}
  @media (prefers-color-scheme: dark){
    rect.timeline-bar[fill="rgb(102, 80, 209)"]{fill:#3e1900} rect.timeline-bar[fill="rgb(35, 139, 145)"]{fill:#a993ff}
    .timeline-key.starts{background:#3e1900!important} .timeline-key.returns{background:#a993ff!important}
    [fill="#cd7335"]{fill:#ffdbb6} [stroke="#cd7335"]{stroke:#ffdbb6}
    .rank-bar i[style*="#cd7335"], .flow-key.outflow{background:#ffdbb6!important;filter:hue-rotate(-180deg) invert(1)}
    .station-count[style*="#cd7335"]{color:#451200!important;border-top-color:#451200!important}
    .leaflet-overlay-pane svg{filter:hue-rotate(-180deg) invert(1)}
  }`;
const renameOrange = (doc) => {
  const walk = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (n.nodeValue.includes("Orange")) n.nodeValue = n.nodeValue.replace(/Orange/g, "Cream");
  }
};
const themeMap = (f) => {
  try {
    const doc = f.contentDocument;
    if (!doc || !doc.head || !doc.body) return;
    if (!doc.getElementById("story-map-theme")) {
      const st = doc.createElement("style");
      st.id = "story-map-theme";
      st.textContent = MAP_CSS;
      doc.head.appendChild(st);
      // the map re-renders its legend text; keep the colour name in step with the new colour
      new MutationObserver(() => renameOrange(doc)).observe(doc.body, { childList: true, subtree: true, characterData: true });
    }
    renameOrange(doc);
  } catch (e) { /* cross-origin or not ready: leave the map as it is */ }
};
const hookMap = (f) => { f.addEventListener("load", () => themeMap(f)); themeMap(f); };

const goTo = (id, label, target = "") => `<button type="button" class="st-go" data-tab="${id}" data-target="${target}">${label} →</button>`;

function render(A) {
  const cold = A.bands[0];
  const wetter = A.weather.find((w) => w.key === "Wetter");
  const lowest = d3.least(A.lows, (d) => d.residual);

  root.innerHTML = `
  <header class="st-hero">
    <p class="st-kicker">Capital Bikeshare × NOAA weather · Washington, D.C. · 2025</p>
    <h1>Warm days fill the docks. <span>Rain and holidays empty them.</span></h1>
    <p class="st-lead">A year of D.C. bike trips in three questions: when people ride, how they ride, and where the bikes end up.</p>
    <div class="st-stats">
      <div class="st-stat st-c-temp"><div class="st-stat-num">+${fmtInt(A.fit.b)}</div><div class="st-stat-sub">trips per day for every 1°F warmer</div></div>
      <div class="st-stat st-c-rain"><div class="st-stat-num">${fmtPctSigned(wetter.vsDry)}</div><div class="st-stat-sub">trips on days with over 0.10 in of rain, vs. dry days</div></div>
      <div class="st-stat st-c-holiday"><div class="st-stat-num">${A.outliers.length}</div><div class="st-stat-sub">outlier days, many tied to holidays or festivals</div></div>
    </div>
  </header>

  <section class="st-section">
    <article class="st-step st-c-temp">
      <div class="st-text">
        <p class="st-step-n">01</p>
        <h3>When do people ride?</h3>
        <p class="st-key">When it is warm. Each 1°F adds about ${fmtInt(A.fit.b)} trips a day. Days with more than 0.10 in of rain average ${Math.abs(wetter.vsDry * 100).toFixed(0)}% fewer trips than dry days, and holidays empty the docks most: ${EVENTS[lowest.day] || fmtDay(lowest.date)} fell ${fmtInt(Math.abs(lowest.residual))} trips short.</p>
        <p class="st-legend"><i class="st-sw st-sw-sun"></i>Dry <i class="st-sw st-sw-rain1"></i>Up to 0.10 in <i class="st-sw st-sw-rain"></i>Over 0.10 in <i class="st-sw st-sw-ring"></i>Outlier day</p>
        <p class="st-try"><b>Scatter plot</b> · one dot per day · try a date range, the rain view, or hover any day</p>
        ${goTo("weather", "Open the scatter plot", "legend")}
      </div>
      <figure class="st-fig"><figcaption>Every day of 2025: trips vs. temperature</figcaption><div class="st-chart" data-chart="scatter"></div></figure>
    </article>

    <article class="st-step st-c-ebike">
      <div class="st-text">
        <p class="st-step-n">02</p>
        <h3>How do they ride?</h3>
        <p class="st-key">Mostly on e-bikes, and even more when it turns cold. E-bikes carry ${(A.eShare * 100).toFixed(0)}% of all trips, but ${(cold.share * 100).toFixed(0)}% on days below 40°F.</p>
        <p class="st-legend"><i class="st-sw st-sw-ebike"></i>E-bike <i class="st-sw st-sw-classic"></i>Classic</p>
        <p class="st-try"><b>Bar charts</b> · trips by month and bike type · try toggling bike types or picking a season</p>
        ${goTo("monthly", "Open the bar charts", "mb-title")}
      </div>
      <figure class="st-fig"><figcaption>Average trips per day, by month and bike type</figcaption><div class="st-chart" data-chart="monthly"></div></figure>
    </article>

    <article class="st-step st-c-map">
      <div class="st-text">
        <p class="st-step-n">03</p>
        <h3>Where do the bikes go?</h3>
        <p class="st-key">Not always back where they started. Some stations see more starts than returns, others the reverse. Trips show the gap, not how many bikes or empty docks a station had.</p>
        <p class="st-legend"><i class="st-sw st-sw-out"></i>More starts <i class="st-sw st-sw-in"></i>More returns</p>
        <p class="st-try"><b>Trip map</b> · starts and returns by station · press play or filter by bike type</p>
        ${goTo("map", "Open the trip map")}
      </div>
      <figure class="st-fig"><figcaption>Net flow by station, June 2025</figcaption>
        <div class="st-map"><iframe src="trip-map/index.html?embed=1&metric=net&interval=month&date=2025-06-01&bike=all" title="Trip map preview: net bike flow by station, June 2025" loading="lazy" tabindex="-1"></iframe></div>
      </figure>
    </article>
  </section>`;

  // the trip map is laid out for a full-width page: render it at 1100px and scale it down to fit
  const fitMap = () => root.querySelectorAll(".st-map").forEach((box) => {
    const f = box.querySelector("iframe"), k = box.clientWidth / 1100;
    if (!k) return;
    f.style.height = `${box.clientHeight / k}px`;
    f.style.transform = `scale(${k})`;
  });
  root.querySelectorAll(".st-map iframe").forEach(hookMap);
  const draw = () => {
    fitMap();
    root.querySelectorAll(".st-chart").forEach((host) => {
      ({ scatter: chartScatter, monthly: chartMonthly })[host.dataset.chart](host, A);
    });
  };
  draw();
  let t;
  window.addEventListener("resize", () => { clearTimeout(t); t = setTimeout(draw, 150); });
  new ResizeObserver(() => { if (!root.querySelector(".st-chart svg") && root.clientWidth) draw(); }).observe(root);

  // "Explore" buttons switch to the matching tab (uses the existing tab buttons, so tabs.js stays in charge)
  root.querySelectorAll(".st-go").forEach((b) => b.addEventListener("click", () => {
    document.getElementById(`tab-btn-${b.dataset.tab}`)?.click();
    const target = b.dataset.target && document.getElementById(b.dataset.target);
    if (target) setTimeout(() => target.scrollIntoView({ behavior: "smooth", block: "start" }), 120);
    else window.scrollTo({ top: 0, behavior: "smooth" });
  }));
}

// About the data tab: day counts and averages per weather group and temperature band
function renderAbout(A) {
  const pct = (v) => (v >= 0 ? "+" : "−") + Math.abs(v * 100).toFixed(0) + "%";
  const w = document.getElementById("ab-weather");
  if (w) w.innerHTML = `<thead><tr><th>Precipitation</th><th>Days</th><th>Trips / day</th><th>vs. dry days</th></tr></thead><tbody>${
    A.weather.map((g) => `<tr><td>${g.key} <span class="ab-sub">${g.sub}</span></td><td>${g.days}</td><td>${fmtInt(g.avg)}</td><td>${g.key === "Dry" ? "—" : pct(g.vsDry)}</td></tr>`).join("")}</tbody>`;
  const b = document.getElementById("ab-bands");
  if (b) b.innerHTML = `<thead><tr><th>Avg temp</th><th>Days</th><th>Trips / day</th><th>E-bike share</th><th>E-bike trips / day</th></tr></thead><tbody>${
    A.bands.map((d) => `<tr><td>${d.label}</td><td>${d.days}</td><td>${fmtInt(d.avg)}</td><td>${(d.share * 100).toFixed(1)}%</td><td>${fmtInt(d.eAvg)}</td></tr>`).join("")}</tbody>`;
}

// About tab contents links: scroll without touching the URL hash (tabs.js reads the hash)
document.querySelectorAll(".ab-toc a").forEach((a) => a.addEventListener("click", (e) => {
  e.preventDefault();
  document.querySelector(a.getAttribute("href"))?.scrollIntoView({ behavior: "smooth", block: "start" });
}));

// the Trip map tab does not depend on the ridership data, so recolour it straight away
const tripFrame = document.getElementById("trip-map-frame");
if (tripFrame) hookMap(tripFrame);

try {
  root.innerHTML = `<p class="st-loading">Loading the 2025 data…</p>`;
  const days = await loadDays();
  const A = analyse(days);
  render(A);
  renderAbout(A);
} catch (e) {
  console.error(e);
  root.innerHTML = `<p class="st-loading">Could not load the data: ${e.message}</p>`;
  document.querySelectorAll("#ab-weather, #ab-bands").forEach((t) => { t.innerHTML = "<tbody><tr><td>Could not load the data.</td></tr></tbody>"; });
}
