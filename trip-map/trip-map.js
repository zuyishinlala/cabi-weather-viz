'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const fmt = new Intl.NumberFormat('en-US');
  const signedFmt = new Intl.NumberFormat('en-US', { signDisplay: 'exceptZero' });
  const dayFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  const monthFormat = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const shortMonth = new Intl.DateTimeFormat('en-US', { month: 'short', timeZone: 'UTC' });
  const monthStarts = [0,31,59,90,120,151,181,212,243,273,304,334,365];
  const parameters = new URLSearchParams(location.search);
  const embedded = parameters.get('embed') === '1';
  if (embedded) document.documentElement.classList.add('trip-map-embedded');
  const initialDate = /^2025-\d{2}-\d{2}$/.test(parameters.get('date') || '') ? parameters.get('date') : '2025-05-15';
  const parsed = Date.parse(initialDate + 'T12:00:00Z');
  const initialDay = Number.isFinite(parsed) ? Math.max(0, Math.min(364, Math.floor((parsed - Date.UTC(2025, 0, 1)) / 86400000))) : 134;
  const state = {
    // Only the Net flow map is shown on the site; the Starts / Returns switch is hidden in index.html.
    metric: 'net',
    mode: parameters.get('interval') === 'day' ? 'day' : 'month',
    bike: ['electric', 'classic'].includes(parameters.get('bike')) ? parameters.get('bike') : 'all',
    // The Heatmap view is turned off (switch hidden in index.html); the map always shows locations.
    view: 'stations',
    day: initialDay, selected: null, playing: false, data: null, weather: {},
    periodCounts: null, daily: null, monthly: null, maxDay: 1, maxMonth: 1
  };
  state.previousView = state.view;
  const metricText = {
    starts: {noun:'starts', title:'Trip starts', explanation:'Borrowing activity at recorded start locations.', timeline:'Trip starts over time'},
    returns: {noun:'returns', title:'Trip returns', explanation:'Returning activity at recorded end locations, dated by return time.', timeline:'Trip returns over time'},
    net: {noun:'net trips', title:'Net flow', explanation:'Returns − starts. Purple: more returns · Orange: more starts.', timeline:'Starts & returns over time'}
  };
  const number = value => state.metric === 'net' ? signedFmt.format(value) : fmt.format(value);
  const locationName = s => s.kind === 'offstation' ? 'Off-station area' : s.name;
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const flowColor = value => state.metric === 'net' && value < 0 ? '#cd7335' : '#6650d1';
  let map, boundary, heat, heatIn, heatOut, markers, selectedRing, tiles, playback;
  let resizeObserver;
  const esc = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const dateFor = index => new Date(Date.UTC(2025, 0, index + 1));
  const monthForDay = index => monthStarts.findIndex((start, i) => i < 12 && index >= start && index < monthStarts[i + 1]);
  const getValue = counts => state.bike === 'electric' ? counts[0] : state.bike === 'classic' ? counts[1] : counts[0] + counts[1] + counts[2];
  const getRowValue = row => state.bike === 'electric' ? row[2] : state.bike === 'classic' ? row[3] : row[2] + row[3] + row[4];
  const bikeLabel = () => state.bike === 'all' ? 'All bikes' : state.bike === 'electric' ? 'E-bike' : 'Classic';
  const periodIndex = () => state.mode === 'day' ? state.day : monthForDay(state.day);
  const periodRange = () => state.mode === 'day' ? [state.day, state.day + 1] : [monthStarts[periodIndex()], monthStarts[periodIndex() + 1]];
  const periodTitle = () => state.mode === 'day' ? dayFormat.format(dateFor(state.day)) : monthFormat.format(dateFor(state.day));

  async function fetchJSON(url) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${url}: ${response.status}`);
    return response.json();
  }

  function prepare(data, returns) {
    state.metrics = CabiFlow.build(data, returns);
    state.originLocations = data.locations;
    state.data = {...data, locations:state.metrics.locations};
    state.returnsMeta = returns.meta;
    activateMetric();
  }

  function activateMetric() {
    const series=state.metrics[state.metric];
    for (const key of ['daily','monthly','byDay','byMonth','maxDay','maxMonth']) state[key]=series[key];
  }

  function periodTotals(metric=state.metric) {
    const [lo,hi]=periodRange(), totals=[0,0,0];
    for(let d=lo;d<hi;d++) state.metrics[metric].daily[d].forEach((v,b)=>totals[b]+=v);
    return totals;
  }

  // Dim everything outside D.C. and outline the District, so the city stands out.
  // Boundary: DC Open Data "Washington DC Administrative Boundary", simplified (data/dc-boundary.json).
  // Drawn in its own pane between the base tiles (200) and the data layers (400).
  function addDCHighlight(feature) {
    if (!feature?.geometry) return;
    map.createPane('dc-mask').style.zIndex = 350;
    map.getPane('dc-mask').style.pointerEvents = 'none';
    const polys = feature.geometry.type === 'Polygon' ? [feature.geometry.coordinates] : feature.geometry.coordinates;
    const toLatLng = ring => ring.map(([lng, lat]) => [lat, lng]);
    const holes = polys.map(poly => toLatLng(poly[0]));
    const world = [[85, -180], [85, 180], [-85, 180], [-85, -180]];
    L.polygon([world, ...holes], { pane: 'dc-mask', stroke: false, fillColor: '#1c1b2e', fillOpacity: .34, interactive: false }).addTo(map);
    L.polygon(holes, { pane: 'dc-mask', color: '#5b48d6', weight: 2, opacity: .85, fill: false, interactive: false }).addTo(map);
  }

  function initMap(dcBoundary) {
    map = L.map('map', { zoomControl: false, attributionControl: true, minZoom: 11, maxZoom: 17, zoomSnap: .25, zoomDelta: .5, scrollWheelZoom: false,
      maxBounds: [[38.65,-77.3],[39.1,-76.7]], maxBoundsViscosity: .8 });
    L.control.zoom({ position: 'topright' }).addTo(map);
    map.attributionControl.setPrefix('');
    tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors'
    }).addTo(map);
    let tileErrors = 0;
    tiles.on('tileerror', () => { tileErrors++; if (tileErrors > 3) $('tile-status').hidden = false; });
    tiles.on('tileload', () => { tileErrors = 0; $('tile-status').hidden = true; });
    // Trip coordinates and the upstream D.C. filter come only from the GitHub
    // project's dc_records table. No external boundary or geocoding is added.
    const located = state.originLocations.filter(s => Number.isFinite(s.lat) && Number.isFinite(s.lng));
    boundary = located.length ? L.latLngBounds(located.map(s => [s.lat,s.lng])) : L.latLngBounds([[38.8,-77.12],[39,-76.9]]);
    addDCHighlight(dcBoundary);
    markers = L.layerGroup().addTo(map);
    selectedRing = L.layerGroup().addTo(map);
    heat = L.heatLayer([], { minOpacity: .13, radius: 30, blur: 23, maxZoom: 11,
      gradient: { .12: '#abdbea', .3: '#83c1ee', .5: '#4d99e2', .7: '#7c6cde', .9: '#613aba', 1: '#45248e' } }).addTo(map);
    heatIn = L.heatLayer([], { minOpacity: .05, radius: 30, blur: 23, maxZoom: 11,
      gradient: { .15: '#e4defa', .4: '#b0a2ee', .65: '#7d66de', .85: '#5b40c9', 1: '#3f2596' } }).addTo(map);
    heatOut = L.heatLayer([], { minOpacity: .05, radius: 30, blur: 23, maxZoom: 11,
      gradient: { .15: '#fbe3d2', .4: '#f2b48a', .65: '#e08549', .85: '#c96a2c', 1: '#94481a' } }).addTo(map);
    resetMap();
    map.on('zoomend', () => {
      // A roughly 350 m smoothing footprint, rather than a fixed pixel size.
      const center = map.getCenter();
      const metersPerPixel = 40075016.686 * Math.cos(center.lat * Math.PI / 180) / Math.pow(2, map.getZoom() + 8);
      const radius = Math.max(8, Math.min(220, 230 / metersPerPixel));
      for (const layer of [heat, heatIn, heatOut]) layer.setOptions({ radius, blur: Math.max(8, radius * .72) });
    });
    map.fire('zoomend');
  }

  function resetMap() { if (map && boundary) map.fitBounds(boundary, { padding: [28, 28], animate: false }); }

  function countsForPeriod(metric=state.metric) {
    return CabiFlow.periodCounts(state.metrics[metric],state.mode,state.day,state.data.locations.length);
  }

  function updateURL() {
    const p = new URLSearchParams({ interval: state.mode, date: state.data.days[state.day], bike: state.bike, view: state.view, metric:state.metric });
    if (embedded) p.set('embed', '1');
    history.replaceState(null, '', `${location.pathname}?${p}${location.hash}`);
  }

  function syncControls() {
    const text=metricText[state.metric],net=state.metric==='net';
    document.body.dataset.metric=state.metric;
    document.querySelectorAll('button[data-metric]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.metric===state.metric));
    document.querySelector('[data-view="heat"]').disabled=false;
    $('net-legend-note').innerHTML = state.view==='heat'
      ? 'Stronger glow = more net trips.'
      : 'Circle size = net trips<br>Dashed = off-station area';
    $('station-view-label').textContent=net?'Locations':'Stations';
    $('metric-explanation').textContent=text.explanation;
    document.querySelectorAll('[data-mode]').forEach(b => b.setAttribute('aria-pressed', b.dataset.mode === state.mode));
    document.querySelectorAll('[data-bike]').forEach(b => b.setAttribute('aria-pressed', b.dataset.bike === state.bike));
    document.querySelectorAll('[data-view]').forEach(b => b.setAttribute('aria-pressed', b.dataset.view === state.view));
    $('time-slider').max = state.mode === 'day' ? '364' : '11';
    $('time-slider').value = String(periodIndex());
    $('time-slider').setAttribute('aria-valuetext', periodTitle());
    $('period-label').textContent = periodTitle();
    $('period-badge').textContent = state.mode === 'day' ? 'Day' : 'Month';
    $('total-block').hidden=net;
    $('total-caption').textContent = net ? '' : `sampled ${state.bike==='all'?'':bikeLabel().toLowerCase()+' '}trip ${text.noun}`;
    $('heat-legend').hidden = net || state.view !== 'heat';
    $('circle-legend').hidden = net || state.view !== 'stations';
    $('net-legend').hidden=!net;
    $('circle-legend-label').textContent=`Circle area = trip ${text.noun}`;
    $('legend-title').textContent = net?'Net flow (trips)':state.view==='heat'?`Trip-${state.metric==='starts'?'start':'return'} concentration`:`Station trip ${text.noun}`;
    $('timeline-title').textContent=text.timeline;
    $('timeline-metric-label').textContent=net?'Sampled starts & returns (trips)':`Sampled trip ${text.noun} (trips)`;
    $('timeline-series-legend').hidden=!net;
    $('timeline-chart').setAttribute('aria-label',`${net?'Starts and returns':text.title} throughout 2025; highlighted interval shown on map`);
    $('coverage-kind').textContent=net?'Sampled starts & returns':`Sampled D.C. ${text.noun}`;
    $('share-stat').hidden=net;
    $('flow-totals').hidden=!net;
    $('share-caption').textContent=`e-bike share · all ${text.noun}`;
    $('ranking-title').textContent=net?'Largest station imbalances':`Most ${text.noun}`;
    $('imbalance-filter').hidden=!net;
    $('ranking-unit').textContent=net?'NET TRIPS':`TRIP ${text.noun.toUpperCase()}`;
    $('detail-chart-title').textContent=`Monthly ${net?'net flow':'trip '+text.noun} (trips/month)`;
    $('map').setAttribute('aria-label',`Interactive map of sampled ${text.title.toLowerCase()} from the D.C. trip records`);
    $('map-caption').textContent=net?'D.C. sample · returns − starts':state.metric==='returns'?'D.C. sample · recorded destinations':'D.C. trip origins · 30% monthly sample';
  }

  // Map transitions: each location's displayed value is tweened from the previous period to
  // the new one, so circles grow/shrink/recolour and the heat layer fades instead of jumping.
  // Markers persist across periods (keyed by location index) rather than being rebuilt.
  const shownValues = new Map();   // location index -> value currently drawn
  const markerByIndex = new Map(); // location index -> L.circleMarker
  let mapFrame = null, mapScene = '';

  function mapTransitionMs() {
    if (reduceMotion.matches) return 0;
    // During playback, glide for most of each step so the year plays as continuous motion.
    if (state.playing) return state.mode === 'day' ? 620 : 1000;
    return 450;
  }

  function markerFor(i, station) {
    let marker = markerByIndex.get(i);
    if (!marker) {
      marker = L.circleMarker([station.lat, station.lng], { radius: 0 });
      marker.on('click', () => selectStation(i, true));
      markerByIndex.set(i, marker);
    }
    return marker;
  }

  function drawMapValues(values, final) {
    const domain = state.mode === 'day' ? state.maxDay : state.maxMonth;
    const net = state.metric === 'net', stations = state.view === 'stations';
    const points = [];
    for (const [i, value] of values) {
      const station = state.data.locations[i];
      if (!Number.isFinite(station.lat) || !Number.isFinite(station.lng)) continue;
      if (value !== 0) points.push([station.lat, station.lng, value]);
      if (station.kind !== 'station' && !net) continue;
      const marker = markerFor(i, station);
      if (value === 0) { if (markers.hasLayer(marker)) markers.removeLayer(marker); continue; }
      const isSelected = i === state.selected;
      marker.setRadius(stations ? Math.sqrt(Math.abs(value) / domain) * 25 : 6);
      marker.setStyle({
        color: net ? flowColor(value) : isSelected ? '#33206b' : '#6853ba', weight: stations ? 1 : 0,
        fillColor: net ? flowColor(value) : isSelected ? '#5636bd' : '#8e78d7',
        dashArray: net && station.kind !== 'station' ? '3 2' : null,
        fillOpacity: stations ? (station.kind === 'station' ? .68 : .3) : .001,
        opacity: stations ? .8 : 0
      });
      if (!markers.hasLayer(marker)) marker.addTo(markers);
    }
    if (final) {
      // Final frame: tooltips with exact values, and larger circles underneath smaller ones.
      const ordered = [...values].filter(([i, v]) => { const m = markerByIndex.get(i); return v !== 0 && m && markers.hasLayer(m); })
        .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
      for (const [i, value] of ordered) {
        const marker = markerByIndex.get(i);
        marker.unbindTooltip().bindTooltip(`${esc(locationName(state.data.locations[i]))} · ${number(value)} ${metricText[state.metric].noun}`, { direction: 'top', offset: [0,-6] });
        marker.bringToFront();
      }
    }
    // A fixed upper intensity threshold emphasizes the common range without
    // rescaling each period; exceptionally busy locations saturate the ramp.
    // Net flow can't be one heatmap (values are signed), so it uses two: purple for net
    // inflow (more returns), orange for net outflow (more starts), each from |net trips|.
    const showHeat = state.view === 'heat';
    heat.setOptions({ max: domain * .65 });
    // Net values are mostly small next to the year's most extreme location, so a linear scale leaves
    // most of D.C. invisible. A square-root scale keeps big flows strongest but shows modest ones too.
    const netWeight = v => Math.sqrt(Math.abs(v) / domain);
    for (const layer of [heatIn, heatOut]) layer.setOptions({ max: .45 });
    // Keep the heat canvases attached while clearing them. Removing a layer during
    // its queued animation frame can leave leaflet.heat with a null map.
    heat.setLatLngs(showHeat && !net ? points : []);
    heatIn.setLatLngs(showHeat && net ? points.filter(p => p[2] > 0).map(([la, ln, v]) => [la, ln, netWeight(v)]) : []);
    heatOut.setLatLngs(showHeat && net ? points.filter(p => p[2] < 0).map(([la, ln, v]) => [la, ln, netWeight(v)]) : []);
  }

  function renderMap() {
    if (mapFrame) cancelAnimationFrame(mapFrame);
    const targets = new Map();
    state.periodCounts.forEach((c, i) => { const v = getValue(c); if (v !== 0) targets.set(i, v); });
    // Only tween between periods of the same kind; a new metric/interval/view changes the scale.
    const scene = `${state.metric}|${state.mode}|${state.view}`;
    const duration = scene === mapScene ? mapTransitionMs() : 0;
    mapScene = scene;
    const from = new Map(shownValues);
    const keys = new Set([...from.keys(), ...targets.keys()]);
    const start = performance.now();
    const step = now => {
      const t = duration ? Math.min(1, (now - start) / duration) : 1;
      const e = d3.easeCubicInOut(t);
      shownValues.clear();
      for (const k of keys) {
        const a = from.get(k) || 0, b = targets.get(k) || 0;
        const v = t === 1 ? b : a + (b - a) * e;
        if (v !== 0) shownValues.set(k, v);
      }
      // keys that reach 0 still need one draw so their marker is removed
      drawMapValues(t === 1 ? new Map([...keys].map(k => [k, targets.get(k) || 0])) : shownValues, t === 1);
      mapFrame = t < 1 ? requestAnimationFrame(step) : null;
    };
    step(start);
    drawSelectedRing();
  }

  function drawSelectedRing() {
    selectedRing.clearLayers();
    if (state.selected === null) return;
    const station = state.data.locations[state.selected];
    if (!Number.isFinite(station.lat) || !Number.isFinite(station.lng)) return;
    L.circleMarker([station.lat, station.lng], { radius: 11, color: flowColor(getValue(state.periodCounts[state.selected])), weight: 2, fillOpacity: 0, interactive: false }).addTo(selectedRing);
    L.circleMarker([station.lat, station.lng], { radius: 2.5, color: 'white', weight: 1.5, fillColor: '#5033a4', fillOpacity: 1, interactive: false }).addTo(selectedRing);
  }

  function renderStats() {
    const counts = state.periodCounts;
    const [lo, hi] = periodRange();
    const totals = periodTotals();
    const base = totals.reduce((a,b) => a+b,0);
    $('total-trips').textContent = state.metric==='net'?'':fmt.format(getValue(totals));
    $('starts-total').textContent=fmt.format(getValue(periodTotals('starts')));
    $('returns-total').textContent=fmt.format(getValue(periodTotals('returns')));
    $('electric-share').textContent = base ? (totals[0] / base * 100).toFixed(1) + '%' : '—';
    const off = counts.reduce((total,c,i) => total + (state.data.locations[i].kind === 'offstation' ? getValue(c) : 0),0);
    const net=state.metric==='net';
    const missing = net ? state.startCounts.reduce((t,c,i)=>t+(!Number.isFinite(state.data.locations[i].lat)?getValue(c):0),0)+state.returnCounts.reduce((t,c,i)=>t+(!Number.isFinite(state.data.locations[i].lat)?getValue(c):0),0) : counts.reduce((t,c,i)=>t+(!Number.isFinite(state.data.locations[i].lat)?getValue(c):0),0);
    $('offstation-note').textContent = `${number(off)} off-station ${metricText[state.metric].noun}${state.view === 'heat' || net ? ' mapped' : ' in total'}.${missing ? ` ${fmt.format(missing)} recorded events have no usable location.` : ''}`;
    const busiest = counts.map((c,i) => ({i,n:getValue(c)})).filter(d => state.data.locations[d.i].kind === 'station' && d.n !== 0 && (!net || (d.n > 0 ? $('show-inflow').checked : $('show-outflow').checked))).sort((a,b) => Math.abs(b.n)-Math.abs(a.n) || a.i-b.i).slice(0,5);
    const list = $('station-list');
    list.replaceChildren();
    if (!busiest.length) { const empty = document.createElement('p'); empty.className = 'empty-stations'; empty.textContent = net?(!$('show-inflow').checked?'No stations with net outflow in this period.':!$('show-outflow').checked?'No stations with net inflow in this period.':'Station starts and returns balance in this period.'):`No recorded station ${metricText[state.metric].noun} in this period.`; list.append(empty); }
    busiest.forEach((s, rank) => {
      const station = state.data.locations[s.i];
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `station-row${state.selected === s.i ? ' selected' : ''}`;
      button.dataset.station = String(s.i);
      button.title = station.name;
      button.setAttribute('aria-label', `${station.name}, ${number(s.n)} ${metricText[state.metric].noun}. Show station details.`);
      button.innerHTML = `<span class="rank">${rank + 1}</span><span class="station-name">${esc(station.name)}</span><span class="station-count" style="color:${net?flowColor(s.n):''}">${number(s.n)}</span><span class="rank-bar"><i style="width:${Math.abs(s.n / busiest[0].n) * 100}%;${net?'background:'+flowColor(s.n):''}"></i></span>`;
      button.addEventListener('click', () => selectStation(s.i, true));
      list.append(button);
    });
    renderWeather(lo, hi);
    renderDetail();
  }

  function renderWeather(lo, hi) {
    const rows = state.data.days.slice(lo,hi).map(day => state.weather[day]).filter(Boolean);
    const temps = rows.map(r => r.tavg_f).filter(v => v !== null && Number.isFinite(v));
    const rain = rows.map(r => r.precip_in).filter(v => v !== null && Number.isFinite(v));
    $('weather').hidden = temps.length === 0;
    if (!temps.length) return;
    const average = temps.reduce((a,b) => a+b,0) / temps.length;
    const amount = rain.reduce((a,b) => a+b,0);
    $('weather').innerHTML = `<span><strong>${average.toFixed(0)}°F</strong> avg · ${rain.length ? amount.toFixed(2) + '″ rain' : 'rain unavailable'}</span><span>DCA${rows.length < hi-lo ? ' · partial' : ''}</span>`;
    $('weather').title = `DCA daily weather from the original GitHub project, used as a nearby airport proxy for D.C. ${temps.length} temperature days; ${rain.length} precipitation days.`;
  }

  function selectStation(index, popup = false) {
    state.selected = index;
    const station = state.data.locations[index];
    renderDetail();
    drawSelectedRing();
    document.querySelectorAll('.station-row').forEach(b => b.classList.toggle('selected', Number(b.dataset.station) === index));
    if (popup && Number.isFinite(station.lat) && Number.isFinite(station.lng)) {
      const counts = state.periodCounts[index];
      L.popup({ autoPan: true, closeButton: true, maxWidth: 250 }).setLatLng([station.lat, station.lng])
        .setContent(`<strong>${esc(locationName(station))}</strong><span class="popup-number" style="color:${flowColor(getValue(counts))}">${number(getValue(counts))}</span> ${esc(metricText[state.metric].noun)}<br>${esc(periodTitle())} · ${esc(bikeLabel().toLowerCase())}<br><span style="color:#686172">${fmt.format(getValue(state.startCounts[index]))} starts · ${fmt.format(getValue(state.returnCounts[index]))} returns<br>Net ${signedFmt.format(getValue(state.returnCounts[index])-getValue(state.startCounts[index]))}</span>`).openOn(map);
    }
  }

  function renderDetail() {
    $('station-detail').hidden = state.selected === null;
    if (state.selected === null) return;
    const station = state.data.locations[state.selected];
    const counts = state.periodCounts[state.selected];
    $('detail-name').textContent = locationName(station);
    $('detail-numbers').innerHTML = `<strong style="color:${flowColor(getValue(counts))}">${number(getValue(counts))}</strong> ${esc(metricText[state.metric].noun)} in this period<span class="detail-flow">${fmt.format(getValue(state.startCounts[state.selected]))} starts · ${fmt.format(getValue(state.returnCounts[state.selected]))} returns · ${esc(bikeLabel().toLowerCase())}</span>`;
    const values = state.byMonth.map((m,i) => ({month:i,value:getValue(m[state.selected])}));
    $('detail-year-label').textContent = `Month (2025) · ${bikeLabel().toLowerCase()}`;
    const host=$('station-sparkline'),width=host.clientWidth||220,height=110;
    const x=d3.scalePoint().domain(d3.range(12)).range([35,width-10]);
    const net=state.metric==='net',maximum=Math.max(1,d3.max(values,d=>Math.abs(d.value)));
    const y=d3.scaleLinear().domain([net?-maximum:0,maximum]).nice().range([height-25,9]);
    const svg=d3.select(host).attr('viewBox',`0 0 ${width} ${height}`).attr('preserveAspectRatio','none');
    svg.selectAll('g.mini-x').data([null]).join('g').attr('class','axis mini-x').attr('transform',`translate(0,${height-25})`).call(d3.axisBottom(x).tickValues([0,5,11]).tickFormat(i=>['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][i]).tickSizeOuter(0));
    svg.selectAll('g.mini-y').data([null]).join('g').attr('class','axis mini-y').attr('transform','translate(35,0)').call(d3.axisLeft(y).ticks(2).tickFormat(d3.format('~s')).tickSizeOuter(0));
    svg.selectAll('line.mini-zero').data(net?[0]:[]).join('line').attr('class','mini-zero').attr('x1',35).attr('x2',width-10).attr('y1',y(0)).attr('y2',y(0)).attr('stroke','#cfc9dd').attr('stroke-dasharray','3 3');
    svg.selectAll('path.station-history').data([values]).join('path').attr('class','station-history').attr('d',d3.line().x(d=>x(d.month)).y(d=>y(d.value))).attr('fill','none').attr('stroke','#9a82cb').attr('stroke-width',1.8);
    svg.selectAll('circle.selected-month').data([values[monthForDay(state.day)]]).join('circle').attr('class','selected-month').attr('cx',d=>x(d.month)).attr('cy',d=>y(d.value)).attr('r',3.5).attr('fill',d=>flowColor(d.value));
    host.setAttribute('aria-label',`${locationName(station)}: monthly sampled ${metricText[state.metric].noun} in trips/month during 2025`);
  }

  // animate=true for data/selection changes (smooth transitions); false for resizes.
  function renderTimeline(animate = false) {
    if (!state.data) return;
    const duration = animate && !reduceMotion.matches ? (state.playing ? 350 : 450) : 0;
    const T = sel => duration ? sel.transition().duration(duration).ease(d3.easeCubicInOut) : sel;
    const svg = $('timeline-chart');
    const width = svg.clientWidth || 600;
    const height = svg.clientHeight || 52;
    const compare=state.metric==='net';
    const colors={starts:'#6650d1',returns:'#238b91'};
    const series=(compare?['starts','returns']:[state.metric]).map((key,index)=>{
      const annual=state.metrics[key][state.mode==='day'?'daily':'monthly'];
      return {key,index,annual,values:annual.map(getValue)};
    });
    // The timeline always shows event volumes. Net flow remains a local measure
    // on the map and in location details. Both event series share a zero baseline
    // and one annual count domain, held fixed across dates and bike filters.
    const maximum=Math.max(1,...series.flatMap(s=>s.annual.map(c=>c.reduce((a,b)=>a+b,0))));
    const selected = periodIndex();
    const count = series[0].values.length;
    const size = width / count;
    const gap = state.mode === 'month' ? Math.min(8, size * .12) : Math.min(.8, size * .16);
    const y=d3.scaleLinear().domain([0,maximum]).nice(3).range([height-2,6]);
    const chart=d3.select(svg).attr('viewBox',`0 0 ${width} ${height}`).attr('preserveAspectRatio','none');
    const dailyLines=compare&&state.mode==='day';
    const bars=dailyLines?[]:series.flatMap(s=>s.values.map((value,i)=>({value,i,series:s.key,seriesIndex:s.index})));
    const insideGap=compare?Math.min(2,(size-gap)*.08):0;
    const barWidth=(size-gap-insideGap)/(compare?2:1);
    const marks=chart.selectAll('rect.timeline-bar').data(bars,d=>d.series+':'+d.i).join(
        enter=>enter.append('rect').attr('y',y(0)).attr('height',0),
        update=>update,
        exit=>T(exit).attr('y',y(0)).attr('height',0).remove())
      .attr('class','timeline-bar').attr('data-period-index',d=>d.i).attr('data-series',d=>d.series).attr('data-count',d=>d.value)
      .attr('x',d=>d.i*size+gap/2+(compare?d.seriesIndex*(barWidth+insideGap):0)).attr('width',Math.max(.2,barWidth))
      .attr('rx',state.mode==='day'?.3:2);
    T(marks).attr('y',d=>y(d.value)).attr('height',d=>y(0)-y(d.value))
      .attr('fill',d=>compare?colors[d.series]:d.i===selected?'#7960cc':'#d9d3e9').attr('fill-opacity',d=>compare?(d.i===selected?1:.5):1);
    marks.selectAll('title').data(d=>[d]).join('title').text(d=>`${state.mode==='day'?dayFormat.format(dateFor(d.i)):monthFormat.format(dateFor(monthStarts[d.i]))}: ${fmt.format(d.value)} ${d.series}`);
    const line=d3.line().curve(d3.curveMonotoneX).x((v,i)=>(i+.5)*size).y(v=>y(v));
    const lines=chart.selectAll('path.timeline-series').data(dailyLines?series:[],d=>d.key).join(
        enter=>enter.append('path').attr('d',s=>line(s.values.map(()=>0))))
      .attr('class','timeline-series').attr('data-series',d=>d.key).attr('fill','none').attr('stroke',d=>colors[d.key])
      .attr('stroke-width',2).attr('stroke-dasharray',d=>d.key==='returns'?'4 3':null);
    T(lines).attr('d',s=>line(s.values));
    const dots=chart.selectAll('circle.timeline-selected-event').data(dailyLines?series:[],d=>d.key).join(
        enter=>enter.append('circle').attr('cx',(selected+.5)*size).attr('cy',y(0)))
      .attr('class','timeline-selected-event').attr('data-series',d=>d.key).attr('data-count',d=>d.values[selected])
      .attr('r',3).attr('fill',d=>colors[d.key]).attr('stroke','#fff').attr('stroke-width',1);
    T(dots).attr('cx',(selected+.5)*size).attr('cy',d=>y(d.values[selected]));
    const axis=$('timeline-y-axis');
    axis.style.top=document.querySelector('.timeline-chart-wrap').offsetTop+'px';
    d3.select(axis).attr('viewBox',`0 0 32 ${height}`).selectAll('g').data([null]).join('g')
      .attr('transform','translate(30,0)').call(d3.axisLeft(y).tickValues([0,y.domain()[1]]).tickFormat(d3.format('.2~s')).tickSize(0).tickPadding(3));
    $('timeline-x-label').textContent=state.mode==='day'?'Date (2025)':'Month (2025)';
    // Bars, labels, cursor and native thumb share the same period cell centers.
    // Insets compensate for the native thumb's diameter at both endpoints.
    document.querySelector('.timeline-track').style.setProperty('--time-slot', `${100 / count}%`);
    $('timeline-cursor').style.left = `${(selected + .5) / count * 100}%`;
    document.querySelectorAll('.timeline-months span').forEach((label, i) => {
      const from = state.mode === 'month' ? i : monthStarts[i];
      const length = state.mode === 'month' ? 1 : monthStarts[i + 1] - monthStarts[i];
      label.style.left = `${from / count * 100}%`;
      label.style.width = `${length / count * 100}%`;
    });
    $('timeline-period').textContent = periodTitle();
  }

  function render() {
    if (!state.data) return;
    state.periodCounts = countsForPeriod();
    state.startCounts = countsForPeriod('starts');
    state.returnCounts = countsForPeriod('returns');
    syncControls();
    if (map) { map.closePopup(); renderMap(); }
    renderStats();
    renderTimeline(true);
    updateURL();
    $('app-message').textContent = state.metric==='net'
      ? `${periodTitle()}: ${$('starts-total').textContent} sampled starts and ${$('returns-total').textContent} returns, ${bikeLabel().toLowerCase()}. The map and station details show local net flow.`
      : `${periodTitle()}: ${$('total-trips').textContent} sampled ${bikeLabel().toLowerCase()} ${metricText[state.metric].noun} from the D.C. trip records.`;
    // Selecting a station grows the panel; keep the map canvas aligned with it.
    requestAnimationFrame(() => { if (map) map.invalidateSize({pan:false}); });
  }

  function stop() {
    clearInterval(playback);
    state.playing = false;
    $('play').setAttribute('aria-label','Play timeline');
    $('play').innerHTML = '<svg class="icon"><use href="#play-icon"/></svg>';
  }
  function play() {
    if (state.playing) { stop(); return; }
    state.playing = true;
    $('play').setAttribute('aria-label','Pause timeline');
    $('play').innerHTML = '<svg class="icon"><use href="#pause-icon"/></svg>';
    playback = setInterval(() => {
      const max = state.mode === 'day' ? 365 : 12;
      const next = (periodIndex() + 1) % max;
      state.day = state.mode === 'day' ? next : monthStarts[next];
      render();
    }, state.mode === 'day' ? 700 : 1150);
  }

  function exportPeriod() {
    const [lo,hi] = periodRange();
    const start = state.data.days[lo];
    const end = state.data.days[hi-1];
    const quote = s => `"${String(s).replace(/"/g,'""')}"`;
    const lines = [['start_date','end_date','location_id','location_name','location_kind','latitude','longitude','electric_starts','classic_starts','other_starts','electric_returns','classic_returns','other_returns','selected_bike_filter','selected_starts','selected_returns','selected_net_flow','selected_metric','selected_metric_value','upstream_monthly_sampling_fraction','scope']];
    state.periodCounts.forEach((counts,i) => {
      const starts=state.startCounts[i],returns=state.returnCounts[i];
      if (!getValue(starts)&&!getValue(returns)) return;
      const s = state.data.locations[i];
      lines.push([start,end,s.id,locationName(s),s.kind,s.lat ?? '',s.lng ?? '',...starts,...returns,state.bike,getValue(starts),getValue(returns),getValue(returns)-getValue(starts),state.metric,getValue(counts),.3,'Same sampled D.C. trip cohort; excludes other inbound trips and rebalancing']);
    });
    const blob = new Blob(['\ufeff' + lines.map(row => row.map(quote).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href=url; a.download=`dc-sample-${state.metric}-${start}-${end}-${state.bike}.csv`;
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  function bindControls() {
    document.querySelectorAll('button[data-metric]').forEach(b=>b.addEventListener('click',()=>{
      if(!state.data||state.metric===b.dataset.metric)return;
      stop();
      if(b.dataset.metric==='net'){state.previousView=state.view;state.view='stations';}
      else if(state.metric==='net')state.view=state.previousView;
      state.metric=b.dataset.metric;activateMetric();render();
    }));
    document.querySelectorAll('[data-mode]').forEach(b => b.addEventListener('click', () => { if (!state.data) return; stop(); state.mode=b.dataset.mode; render(); }));
    document.querySelectorAll('[data-bike]').forEach(b => b.addEventListener('click', () => { if (!state.data) return; state.bike=b.dataset.bike; render(); }));
    document.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', () => { if (!state.data || false) return; state.view=b.dataset.view; render(); }));
    $('time-slider').addEventListener('input', e => {
      stop(); const value=Number(e.target.value); state.day=state.mode==='day' ? value : monthStarts[value]; render();
    });
    // Clicking or scrubbing the chart also moves the accessible native slider.
    const track = document.querySelector('.timeline-chart-wrap');
    function selectAt(event) {
      if (!state.data) return;
      const rect=track.getBoundingClientRect();
      const count=state.mode==='day'?365:12;
      const index=Math.max(0,Math.min(count-1,Math.floor((event.clientX-rect.left)/rect.width*count)));
      stop(); state.day=state.mode==='day'?index:monthStarts[index]; render();
    }
    track.addEventListener('pointerdown', e => { if (!state.data) return; track.setPointerCapture(e.pointerId); selectAt(e); });
    track.addEventListener('pointermove', e => { if (track.hasPointerCapture(e.pointerId)) selectAt(e); });
    track.addEventListener('pointerup', e => { if (track.hasPointerCapture(e.pointerId)) track.releasePointerCapture(e.pointerId); });
    $('play').addEventListener('click',play);
    $('reset-map').addEventListener('click',resetMap);
    $('download').addEventListener('click',exportPeriod);
    const clearSelection = () => { if (state.selected === null && !map?._popup?.isOpen()) return; state.selected=null; map.closePopup(); renderStats(); drawSelectedRing(); };
    $('close-detail').addEventListener('click', clearSelection);
    // Imbalance list: show net inflow (+), net outflow (−) or both; at least one stays checked.
    for (const [id, other] of [['show-inflow','show-outflow'],['show-outflow','show-inflow']]) {
      $(id).addEventListener('change', () => { if (!$(id).checked && !$(other).checked) $(other).checked = true; if (state.data) renderStats(); });
    }
    // The station popup and "Selected location" panel close on any click outside them (or Esc),
    // not only via ×. Clicks on markers, the station list, the panel itself and the controls
    // (time, bike type, view) keep the selection so its history can be followed over time.
    document.addEventListener('click', e => {
      if (!map || !e.target.isConnected || e.target.closest('.leaflet-interactive, .leaflet-popup, .leaflet-control, .station-row, #station-detail, .timeline-panel, .toolbar, .metric-toolbar, button, input, a')) return;
      clearSelection();
    });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && map) clearSelection(); });
    document.addEventListener('visibilitychange',() => { if (document.hidden) stop(); });
    resizeObserver = new ResizeObserver(() => { renderTimeline(); if(state.data)renderDetail(); if (map) map.invalidateSize({pan:false}); });
    resizeObserver.observe($('timeline-chart'));
  }

  async function init() {
    bindControls();
    try {
      const [data, returns, weather, dcBoundary] = await Promise.all([
        fetchJSON('data/trips-2025.json'),
        fetchJSON('data/returns-2025.json'),
        fetchJSON('data/weather-2025.json').catch(() => ({})),
        fetchJSON('data/dc-boundary.json').catch(() => null)
      ]);
      if (typeof CabiFlow === 'undefined') throw new Error('The event aggregation module could not load.');
      prepare(data,returns); state.weather=weather;
      if (typeof d3 === 'undefined') throw new Error('The bundled D3 chart library could not load.');
      if (typeof L === 'undefined' || typeof L.heatLayer !== 'function') throw new Error('The map library could not load. Reload this page to try again.');
      initMap(dcBoundary);
      for (const id of ['time-slider','play','download']) $(id).disabled=false;
      document.querySelectorAll('button[data-metric]').forEach(b=>b.disabled=false);
      $('map-loading').hidden=true;
      render();
    } catch (error) {
      console.error('Unable to load D.C. trip map:',error);
      $('map-loading').innerHTML = '<span>We couldn’t load the trip map. Please refresh to try again.</span>';
      $('map-loading').setAttribute('role','alert');
      $('period-label').textContent='Data unavailable';
      $('app-message').textContent='The trip map could not load. Refresh to try again.';
    }
  }
  init();
})();
