-- ============================================================================
-- Capital Bikeshare × Weather — Supabase setup
-- Run once in Supabase Dashboard → SQL Editor.
-- Re-run only the REFRESH line at the bottom after loading new ride data.
-- ============================================================================

-- 1) Helpful index on the raw table (speeds up the rollup below)
create index if not exists dc_records_started_at_idx
  on public.dc_records (started_at);

-- 2) Pre-aggregated daily trip counts per start station and bike type
--    (bike = 'electric' for rideable_type 'electric_bike', otherwise 'classic').
--    The browser never touches the millions of raw rows — only this rollup.
drop materialized view if exists public.daily_station_trips cascade;
create materialized view public.daily_station_trips as
select
  started_at::date                                              as day,
  coalesce(nullif(trim(start_station_name), ''), '(No station / dockless)') as station,
  case when rideable_type = 'electric_bike' then 'electric' else 'classic' end as bike,
  count(*)::int                                                 as trips,
  -- ride time: only rides of 1 min – 3 h (shorter = re-docks/errors, longer = lost/unreturned bikes)
  sum(extract(epoch from (ended_at - started_at)) / 60.0)
    filter (where ended_at - started_at between interval '1 minute' and interval '3 hours') as ride_min_sum,
  count(*) filter (where ended_at - started_at between interval '1 minute' and interval '3 hours')::int as ride_n
from public.dc_records
where started_at is not null
group by 1, 2, 3;

create index daily_station_trips_station_day_idx on public.daily_station_trips (station, day);
create index daily_station_trips_day_idx         on public.daily_station_trips (day);

-- Materialized views are exposed by the REST API and can't have RLS,
-- so hide it; the page reads it only through the functions below.
revoke all on public.daily_station_trips from anon, authenticated;

-- 3) Daily ridership joined with weather.
--    p_station = null  → all stations combined
--    Days inside the data range with zero trips for a station are kept (as 0),
--    so the regression isn't biased toward busy days.
--    Assumes dca_weather.date is text formatted 'YYYY-MM-DD'.
drop function if exists public.get_daily_ridership(text);  -- return columns changed
create or replace function public.get_daily_ridership(p_station text default null)
returns table (
  day            text,
  trips          bigint,
  electric_trips bigint,
  classic_trips  bigint,
  avg_min          double precision,  -- average ride time (minutes), all bikes
  avg_min_electric double precision,
  avg_min_classic  double precision,
  tavg_f       double precision,
  tmax_f       bigint,
  tmin_f       bigint,
  precip_in    double precision,
  snowfall_in  double precision
)
language sql
stable
security definer
set search_path = public
as $$
  with bounds as (
    select to_char(min(d.day), 'YYYY-MM-DD') as lo,
           to_char(max(d.day), 'YYYY-MM-DD') as hi
    from daily_station_trips d
  ),
  agg as (
    select to_char(d.day, 'YYYY-MM-DD') as day,
           sum(d.trips)::bigint as trips,
           sum(d.trips) filter (where d.bike = 'electric')::bigint as electric_trips,
           sum(d.trips) filter (where d.bike = 'classic')::bigint  as classic_trips,
           (sum(d.ride_min_sum) / nullif(sum(d.ride_n), 0))::double precision as avg_min,
           (sum(d.ride_min_sum) filter (where d.bike = 'electric') / nullif(sum(d.ride_n) filter (where d.bike = 'electric'), 0))::double precision as avg_min_electric,
           (sum(d.ride_min_sum) filter (where d.bike = 'classic')  / nullif(sum(d.ride_n) filter (where d.bike = 'classic'), 0))::double precision  as avg_min_classic
    from daily_station_trips d
    where p_station is null or d.station = p_station
    group by d.day
  )
  select w.date, coalesce(a.trips, 0), coalesce(a.electric_trips, 0), coalesce(a.classic_trips, 0),
         a.avg_min, a.avg_min_electric, a.avg_min_classic, w.tavg_f, w.tmax_f, w.tmin_f, w.precip_in, w.snowfall_in
  from dca_weather w
  cross join bounds b
  left join agg a on a.day = w.date
  where w.date between b.lo and b.hi
  order by w.date;
$$;

-- 4) Station list for the search bar autocomplete (busiest first)
create or replace function public.list_stations()
returns table (station text, total_trips bigint)
language sql
stable
security definer
set search_path = public
as $$
  select d.station, sum(d.trips)::bigint
  from daily_station_trips d
  group by d.station
  order by 2 desc;
$$;

revoke execute on function public.get_daily_ridership(text) from public;
revoke execute on function public.list_stations()           from public;
grant  execute on function public.get_daily_ridership(text) to anon, authenticated;
grant  execute on function public.list_stations()           to anon, authenticated;

-- 5) Make sure the raw tables are NOT readable with the public anon key
--    (the anon key ships inside the GitHub Pages site).
alter table public.dc_records  enable row level security;
alter table public.dca_weather enable row level security;

-- After loading new ride data later, run:
-- refresh materialized view public.daily_station_trips;
