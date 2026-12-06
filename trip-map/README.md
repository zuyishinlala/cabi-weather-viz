# Trip Map — D.C. Capital Bikeshare, 2025

An independent, buildless HTML/CSS/JavaScript module for the project's Trip Map. This folder contains the map and its own assets, processed data and documentation. It runs without the parent dashboard, weather analysis page or monthly comparison page.

## Features

- Starts, Returns and local Net flow (`returns − starts`).
- Heatmap or station/location circles, bike-type filter, map reset and period CSV export.
- Daily/monthly time slider and playback for all of 2025.
- In net mode, the timeline compares start/return volumes: paired monthly D3 bars or two daily D3 lines. The overview shows starts and returns; local imbalances remain on the map and in station details.
- Ranked locations and selected-location monthly D3 history.
- Responsive layout and an optional compact iframe presentation.

## Quick start

Serve the folder over HTTP rather than opening `index.html` with `file://`:

```sh
cd trip-map
python3 -m http.server 8000
```

Open `http://localhost:8000/`. No npm install or frontend build is required.

To add this work to an existing GitHub project, copy the entire **trip-map/** folder into the repository, keeping all its contents together. Its page is then available under the existing site's `trip-map/` path. The integrator can link to that page or embed it. See **INTEGRATION.md** for the integration contract, parameters and data schema. `integration-example.html` demonstrates the iframe option.

## Files

| Path | Responsibility |
| --- | --- |
| `index.html` | Independent map page and accessible controls |
| `trip-map.js` | Map rendering, filters, timeline, details, playback and CSV |
| `flow-model.js` | Validated aggregation of starts, returns and signed local flow |
| `styles/` | Map layout, timeline, flow display and standalone/embed shell |
| `vendor/` | Bundled D3, Leaflet, leaflet.heat and their licenses |
| `data/` | Processed trip/return/weather snapshots and provenance audits |
| `scripts/` | Optional data rebuilding, asset hash update and calculation checks |
| `INTEGRATION.md` | Instructions for the person integrating the final website |
| `integration-example.html` | Same-origin iframe example with viewport-size controls |

## Data provenance

All trip counts, source location coordinates and DCA daily weather come only from [zuyishinlala/cabi-weather-viz](https://github.com/zuyishinlala/cabi-weather-viz) and its connected `public.dc_records` table / `get_daily_ridership` RPC. No new trip dataset, station directory, geocoder or boundary file is introduced.

- Scope: the project's D.C. sample, January 1–December 31, **2025**.
- Sampling: **30% proportional sampling within each month**, applied upstream. This module does not resample or expand the counts.
- Current snapshot: **1,647,739 starts and 1,647,739 recorded returns**, from the same validated ride cohort. These totals differ from the report's 1,647,259 figure; the difference is preserved in `data/audit.json`.
- Starts are dated by recorded local `started_at`; returns by recorded local `ended_at`. Monthly totals can differ because a ride may cross a month boundary.
- Net flow is a local balance in this sample, not inventory or a complete D.C. fleet balance. Trips absent from the source table and operator rebalancing are not included. Recorded destinations may extend outside D.C.
- Individual ride IDs and database credentials are **not** included in the browser files. Both data audits explain coverage and validation.

The browser fetches JSON from this module's own `data/` folder. Internet access is used for OpenStreetMap basemap tiles and Google Fonts; neither supplies trip observations. Fonts have system-font fallbacks, and recorded locations remain visible if tiles fail.

## D3 work in this module

`trip-map.js` uses explicit D3 selections, data binding and SVG joins for the time chart and the selected-location monthly history. The time chart has an event-type legend where it shows both starts and returns. Count/history headings and axes identify trips and the 2025 time interval. The Leaflet geographic map is an additional view.

## Optional maintenance

Calculation checks use Node's standard library:

```sh
node scripts/check_flows.cjs
```

After CSS/JavaScript edits, update asset hashes:

```sh
python3 scripts/version_assets.py
```

The supplied snapshots are sufficient for hosting. A full data refresh requires Python `pandas` and `numpy`, access to the original project's endpoints, and both commands below. The return builder checks that the cohort still matches the start snapshot.

```sh
python3 scripts/build_data.py --cache /tmp/cabi-dc-cache
python3 scripts/build_returns.py --cache /tmp/cabi-return-cache --source-cache /tmp/cabi-dc-cache
```

These standalone rebuild scripts produce only map snapshots and audits, not the other dashboard pages or their chart datasets. Database connection settings are read into memory from the original public GitHub configuration and are not saved in the module.

## Attribution

- D3 7.9.0: ISC license in `vendor/d3-LICENSE.txt`.
- Leaflet 1.9.4 and leaflet.heat/simpleheat: licenses included under `vendor/`.
- Basemap: © OpenStreetMap contributors; attribution remains visible on the map.
- DM Sans and DM Mono: Google Fonts, with local system-font fallbacks.
