#!/usr/bin/env python3
"""Build return events ONLY from the original GitHub-connected dc_records cohort.

python3 scripts/build_returns.py --cache /tmp/cabi-return-cache
Optional --source-cache validates every ride ID against a previous raw start cache.
No credentials or individual ride records are written into the hosted website.
"""
import argparse, collections, concurrent.futures, csv, datetime as dt, hashlib
import io, json, math, re, time, urllib.error, urllib.parse, urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SITE = ROOT / 'dist' if (ROOT / 'dist' / 'index.html').exists() else ROOT
RAW = 'https://raw.githubusercontent.com/zuyishinlala/cabi-weather-viz/main/'
FIELDS = ['ride_id', 'rideable_type', 'started_at', 'ended_at', 'end_station_id',
          'end_station_name', 'end_lat', 'end_lng']

def request(url, headers=None):
    for attempt in range(5):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers or {}), timeout=90) as response:
                return response.read()
        except urllib.error.HTTPError as error:
            if error.code not in (429, 500, 502, 503, 504) or attempt == 4:
                raise RuntimeError(f'Original project endpoint returned HTTP {error.code}') from None
        except (TimeoutError, urllib.error.URLError):
            if attempt == 4:
                raise RuntimeError('Original project endpoint timed out') from None
        time.sleep(min(2 ** attempt, 16))

def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--cache', required=True, type=Path)
    p.add_argument('--source-cache', type=Path)
    p.add_argument('--workers', type=int, default=12)
    args = p.parse_args(); args.cache.mkdir(parents=True, exist_ok=True)
    source = json.loads((SITE / 'data/trips-2025.json').read_text())
    config = request(RAW + 'config.js').decode()
    url = re.search(r'SUPABASE_URL\s*=\s*["\x27]([^"\x27]+)', config).group(1)
    key = re.search(r'SUPABASE_ANON_KEY\s*=\s*["\x27]([^"\x27]+)', config).group(1)
    headers = {'apikey': key, 'Authorization': 'Bearer ' + key, 'Accept': 'text/csv'}
    expected = collections.Counter()
    expected_bikes = collections.Counter()
    for day, loc, electric, classic, other in source['rows']:
        date = source['days'][day]
        expected[date] += electric + classic + other
        for bike, value in zip(('electric', 'classic', 'other'), (electric, classic, other)):
            expected_bikes[(date, bike)] += value
    tasks = [(day, offset, min(1000, count - offset)) for day, count in expected.items() for offset in range(0, count, 1000)]
    def page(task):
        day, offset, size = task
        path = args.cache / f'{day}-{offset:05d}.csv'
        if path.exists():
            content = path.read_text()
        else:
            tomorrow = (dt.date.fromisoformat(day) + dt.timedelta(days=1)).isoformat()
            query = urllib.parse.urlencode([('select', ','.join(FIELDS)), ('started_at', 'gte.' + day),
                    ('started_at', 'lt.' + tomorrow), ('order', 'started_at.asc,ride_id.asc'),
                    ('offset', str(offset)), ('limit', str(size))])
            content = request(url + '/rest/v1/dc_records?' + query, headers).decode()
            path.with_suffix('.partial').write_text(content)
        records = list(csv.DictReader(io.StringIO(content)))
        if len(records) != size or any(r['started_at'][:10] != day for r in records):
            raise ValueError(f'Original cohort changed or incomplete page: {day} offset {offset}')
        if not path.exists(): path.with_suffix('.partial').rename(path)
        return records
    locations = [dict(s) for s in source['locations']]
    location_index = {s['id']: i for i, s in enumerate(locations)}
    position_sums = collections.defaultdict(lambda: [0., 0., 0])
    events = collections.Counter(); starts = collections.Counter(); seen = set()
    audit = collections.Counter(); started = time.monotonic()
    print(f'Fetching {len(tasks):,} pages from the original GitHub-connected table.', flush=True)
    with concurrent.futures.ThreadPoolExecutor(max_workers=args.workers) as pool:
        futures = [pool.submit(page, task) for task in tasks]
        for done, future in enumerate(concurrent.futures.as_completed(futures), 1):
            for r in future.result():
                ride = r['ride_id']
                if ride in seen: raise ValueError('Duplicate ride ID in original cohort')
                seen.add(ride)
                bike = 0 if r['rideable_type'] == 'electric_bike' else 1
                starts[(r['started_at'][:10], ('electric', 'classic')[bike])] += 1
                audit['source_rows'] += 1
                try: end = dt.date.fromisoformat(r['ended_at'][:10])
                except (ValueError, TypeError): audit['missing_or_invalid_end_time'] += 1; continue
                if end.year != 2025:
                    audit['end_outside_2025'] += 1; continue
                audit['returns_in_2025'] += 1
                try:
                    lat, lng = float(r['end_lat']), float(r['end_lng'])
                    valid = math.isfinite(lat) and math.isfinite(lng) and -90 <= lat <= 90 and -180 <= lng <= 180 and (lat != 0 or lng != 0)
                except (ValueError, TypeError): valid = False
                station = r['end_station_id'].strip()
                name = r['end_station_name'].strip()
                if station: loc, kind = 's:' + station, 'station'
                elif valid:
                    loc = f'g:{math.floor(lat / .0015)}:{math.floor(lng / .002)}'
                    kind, name = 'offstation', 'Off-station returns'
                    audit['offstation_returns'] += 1
                else:
                    loc, kind, name = 'u:returns', 'unmapped', 'Returns without usable coordinates'
                    audit['offstation_returns'] += 1
                if not valid: audit['invalid_end_coordinates'] += 1
                if loc not in location_index:
                    location_index[loc] = len(locations)
                    locations.append({'id': loc, 'name': name or 'Unnamed station', 'kind': kind, 'lat': None, 'lng': None})
                index = location_index[loc]
                if valid:
                    sums = position_sums[index]; sums[0] += lat; sums[1] += lng; sums[2] += 1
                events[((end - dt.date(2025, 1, 1)).days, index, bike)] += 1
            if done % 50 == 0 or done == len(tasks):
                print(f'{done:,}/{len(tasks):,} pages; {audit["source_rows"]:,} source records; {time.monotonic()-started:.0f}s', flush=True)
    if starts != +expected_bikes: raise ValueError('Source daily bike totals differ from the hosted start snapshot')
    audit['duplicate_ride_ids'] = audit['source_rows'] - len(seen)
    if args.source_cache:
        remaining = seen.copy()
        for file in sorted(args.source_cache.glob('github-dc-2025-*.csv')):
            with file.open() as stream:
                for r in csv.DictReader(stream):
                    if r['ride_id'] not in remaining: raise ValueError('Source start and return ride IDs differ')
                    remaining.remove(r['ride_id'])
        if remaining: raise ValueError('Source start cache is incomplete')
        audit['ride_ids_matched_to_start_cache'] = len(seen)
    # Preserve all original location positions; new destination locations use recorded ends.
    for index, sums in position_sums.items():
        if locations[index]['lat'] is None:
            locations[index]['lat'] = round(sums[0] / sums[2], 6)
            locations[index]['lng'] = round(sums[1] / sums[2], 6)
    rows = []
    keys = sorted({(d, loc) for d, loc, _ in events})
    for day, loc in keys:
        rows.append([day, loc, events[(day, loc, 0)], events[(day, loc, 1)], 0])
    audit['unmapped_returns'] = sum(sum(r[2:]) for r in rows if locations[r[1]]['lat'] is None)
    audit['mapped_returns'] = audit['returns_in_2025'] - audit['unmapped_returns']
    audit['destination_station_count'] = len({r[1] for r in rows if locations[r[1]]['kind'] == 'station'})
    audit['additional_destination_stations'] = sum(s['kind'] == 'station' for s in locations[len(source['locations']):])
    audit['returns_at_source_station_ids'] = sum(sum(r[2:]) for r in rows if r[1] < len(source['locations']) and locations[r[1]]['kind'] == 'station')
    assert sum(sum(r[2:]) for r in rows) == audit['returns_in_2025']
    assert audit['source_rows'] == source['meta']['total_trips']
    for field in ['missing_or_invalid_end_time','end_outside_2025','invalid_end_coordinates']:
        audit.setdefault(field, 0)
    meta = {**dict(audit), 'total_trips': audit['returns_in_2025'], 'timezone': 'America/New_York',
            'start_snapshot_sha256': hashlib.sha256((SITE / 'data/trips-2025.json').read_bytes()).hexdigest(),
            'event_date': 'Recorded local ended_at date; starts use recorded local started_at date.',
            'source_repository': 'https://github.com/zuyishinlala/cabi-weather-viz', 'source_table': 'public.dc_records',
            'cohort': 'The same sampled trips that produced trips-2025.json; no external ride dataset.',
            'scope': 'Destinations of the project D.C. sample, including destinations outside D.C. Other inbound trips and operator rebalancing are absent.',
            'position_rule': 'Preserve original source location positions; new stations/cells use mean recorded end coordinates.',
            'net_definition': 'Recorded returns minus starts in the same period, location and bike type; not actual inventory change.',
            'sampling_fraction': .3, 'sampled_again': False, 'counts_scaled_to_population': False}
    result = {'schema': 1, 'year': 2025, 'days': source['days'], 'locations': locations, 'rows': rows, 'meta': meta}
    target = SITE / 'data/returns-2025.json'
    target.write_text(json.dumps(result, separators=(',', ':'), allow_nan=False))
    (SITE / 'data/returns-audit.json').write_text(json.dumps(meta, indent=2, allow_nan=False))
    print(json.dumps(meta, indent=2), flush=True)

if __name__ == '__main__': main()
