# Capital Bikeshare × D.C. Weather — interactive scatter

Static site (no build step) that reads from Supabase and plots daily trips vs. average
temperature, with a Huber robust trend line and outlier days (|residual| > 1.96σ).

## 1. Supabase (one time)
1. Dashboard → **SQL Editor** → paste and run `supabase/setup.sql`.
   - It builds `daily_station_trips` (a daily-per-station rollup), plus the RPCs
     `get_daily_ridership(p_station)` and `list_stations()`, and turns on RLS for the raw tables.
   - Assumes `dca_weather.date` is text like `2025-05-13`.
2. After loading more ride data: `refresh materialized view public.daily_station_trips;`

## 2. Configure
Put your Project URL and the **anon / public** key in `config.js`
(Project Settings → API). Never the `service_role` key.

## 3. Run locally
```bash
npm install      # first time only (installs nodemon)
npm run dev      # http://localhost:8000 — browser reloads on file changes
```
`npm run dev` runs `dev.py` under nodemon: editing html/js/css/gif reloads the browser,
and editing `dev.py` itself restarts the server. Without Node: `python3 dev.py`.
(Opening index.html directly via file:// won't work — ES modules need a server.)

## 4. Deploy to GitHub Pages
```bash
git init && git add . && git commit -m "Cabi visualization"
git branch -M main
git remote add origin https://github.com/<you>/<repo>.git
git push -u origin main
```
GitHub → repo **Settings → Pages** → Source: *Deploy from a branch* → `main` / `/ (root)`.

## Cache busting (run before each commit)
```bash
npm run version-assets
```
Stamps `?v=<hash>` onto the scripts/styles in `index.html` (and the files they load), so
visitors never get a fresh `index.html` mixed with cached old scripts after a deploy.

## Using the page
- **Start date / End date** (calendar pickers) choose which days are plotted and fitted.
  Defaults to the latest year in the data; **Reset** goes back to that.
- **Trips per day** (top-left): Both / E-bike / Classic bike. **X axis**: Temperature or Rain.
- Click any dot or table row to focus that day. Hover Cherry Blossom Festival (Mar 20 – Apr 13)
  or Christmas holiday (Dec 20 – 31) days to see the GIF tooltip.
