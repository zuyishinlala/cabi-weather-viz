# Trip Map integration handoff

## Recommended integration boundary

Treat **trip-map/** as one self-contained static page. Keep its HTML, scripts, styles, data and vendors together. It uses relative paths and can live at any nested path in the final GitHub Pages repository.

The simplest options are a navigation link to `trip-map/`, or a **same-origin iframe**. The iframe keeps the module's global CSS, DOM IDs and D3/Leaflet globals separate from the host page. Do not paste its scripts/styles directly into an existing dashboard document: it is not a framework component or a `mount()` API.

### Navigation link

```html
<a href="trip-map/">Trip map</a>
```

### Embed in the final site's page

```html
<iframe
  title="D.C. Capital Bikeshare Trip Map, 2025"
  src="trip-map/index.html?embed=1&amp;metric=net&amp;interval=month&amp;date=2025-06-01&amp;bike=all"
  style="display:block;width:100%;height:1050px;border:0"
  loading="lazy">
</iframe>
```

`embed=1` hides this module's top header, introductory text and footer so the final site can supply its own shell. Controls, legends, data-scope note, map and charts remain visible. Increase iframe height or allow its internal scrolling on narrow screens. The iframe does not automatically resize its parent's document.

Paths in these snippets are relative to the final page. Adjust the `trip-map/` prefix if that page is itself nested. Host the module on the final site's own origin; the public demonstration URL is for review, not a required production dependency.

## Initial filter contract

| URL parameter | Accepted values | Default / behavior |
| --- | --- | --- |
| `metric` | `starts`, `returns`, `net` | `starts`; net mode uses signed location circles |
| `interval` | `day`, `month` | `month` |
| `date` | `2025-MM-DD` | `2025-05-15`; month view uses that date's month |
| `bike` | `all`, `electric`, `classic` | `all` |
| `view` | `heat`, `stations` | `heat`; forced to `stations` for net mode |
| `embed` | `1` | Omitted = standalone shell; preserved when filters update |

Changing a filter updates the child page's URL, so it can be bookmarked independently. If the parent has its own filters, set/reload the iframe `src` with the desired parameters. The module does not write to the parent URL or expose a cross-window messaging API. Add `#timeline` to a direct link to focus the time controls.

## Runtime dependencies

The page loads its **own local** vendor scripts in this order: D3, Leaflet, leaflet.heat, `flow-model.js`, then `trip-map.js`. Do not also load these files into the host page when using an iframe.

No API key, Supabase connection, npm build or server-side application is required at runtime. Serve with HTTP/HTTPS. The project-wide GitHub Pages publishing configuration remains the integrator's responsibility; this folder contains no hosting account identity.

## Processed data contract

| File | Required at runtime | Shape |
| --- | --- | --- |
| `data/trips-2025.json` | Yes | `{schema:1, year:2025, days, locations, rows, meta}` |
| `data/returns-2025.json` | Yes | Same schema, with aligned/extended location list and return events |
| `data/weather-2025.json` | Optional | Date-keyed objects with `tavg_f`, `precip_in`, `snowfall_in`; missing weather hides its summary |
| `data/dc-boundary.json` | Optional | GeoJSON Feature: D.C. outline from DC Open Data (Washington DC Administrative Boundary), simplified to ~9 m. Used only to outline D.C. and dim the area outside it; missing file skips the highlight |
| `data/audit.json` | Documentation | Start-source provenance and reconciliation |
| `data/returns-audit.json` | Documentation | Return dates, coordinate coverage and cohort checks |

`days` is the chronological array of all 365 ISO dates in 2025. Each sparse event row is:

```js
[day_index, location_index, electric_count, classic_count, other_count]
```

Counts are nonnegative integers. A location is `{id, name, kind, lat, lng}`, where `kind` is `station`, `offstation` or `unmapped`. Station IDs use the `s:` prefix; off-station grid IDs use `g:`. Do not match locations by display name.

The return location list must begin with the complete start location list in the same order and with the same IDs. Additional destinations may follow. Both snapshots must have identical `days`; their row sums must match their own `meta.total_trips`. Replace the start and return snapshots together after a refresh. `flow-model.js` validates IDs, dates, counts and totals before rendering.

The supplied cohort has 1,647,739 starts and returns. The record total, 30% sample interpretation and coverage restrictions must remain attached to the data when this module is integrated. Off-station events contribute to totals and concentration. Local net flow is returns minus starts for the same period, location and selected bike type.

## Acceptance checks for the integrator

1. Open the module at its final nested URL in a signed-out browser and verify the hosted JSON files load.
2. Switch Starts / Returns / Net flow, all/electric/classic, and Day / Month. Move the slider and try playback.
3. In net mode, confirm the overview and timeline show start/return volumes while the map/ranking/location history retain local net values.
4. Select a location and download a period CSV. Keep OpenStreetMap attribution visible.
5. Check a narrow viewport and the iframe height/scrolling. Test parent styles independently; they should not affect the iframe's document.
6. If desired, run `node scripts/check_flows.cjs` from this folder and update asset hashes after source edits.

The time chart uses D3 joins for paired monthly bars or daily lines. The selected-location history is also an SVG/D3 chart. Other dashboard modules can be integrated separately by their owners.
