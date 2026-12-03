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
python3 -m http.server 8000   # then open http://localhost:8000
```
(Opening index.html directly via file:// won't work — ES modules need a server.)

## 4. Deploy to GitHub Pages
```bash
git init && git add . && git commit -m "Cabi visualization"
git branch -M main
git remote add origin https://github.com/<you>/<repo>.git
git push -u origin main
```
GitHub → repo **Settings → Pages** → Source: *Deploy from a branch* → `main` / `/ (root)`.

## Using the search bar
- **Date** (`2025-05-13`, `5/13/2025`, `May 13`) → highlights that day and pins its tooltip.
- Click any dot or any table row to focus that day. Use the × chips to reset.
