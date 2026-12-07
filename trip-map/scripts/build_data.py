#!/usr/bin/env python3
"""Build the DC map ONLY from data connected by the user's GitHub repository.

python scripts/build_data.py --cache /absolute/path/to/dc-cache
Requires pandas/numpy. Credentials are read in memory and never printed or saved.
No external trip archives, boundaries, station directories or geocoding are used.
"""
import argparse, concurrent.futures, datetime as dt, hashlib, io, json, re, time
from pathlib import Path
import urllib.error, urllib.parse, urllib.request
import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
REPO = 'https://github.com/zuyishinlala/cabi-weather-viz'
RAW = 'https://raw.githubusercontent.com/zuyishinlala/cabi-weather-viz/main/'
COLS = ['ride_id','rideable_type','started_at','start_station_name','start_station_id','start_lat','start_lng']
YEAR = 2025

def request(url, headers=None, body=None):
    for attempt in range(4):
        try:
            req = urllib.request.Request(url,headers=headers or {},data=body)
            with urllib.request.urlopen(req,timeout=90) as response:
                return response.read(),response.headers.get('Content-Range')
        except urllib.error.HTTPError as error:
            if error.code not in [429,500,502,503,504] or attempt==3:
                detail=error.read().decode(errors='replace')[:350]
                raise RuntimeError(f'Project data endpoint HTTP {error.code}: {detail}') from error
        except (TimeoutError,urllib.error.URLError):
            if attempt==3: raise
        time.sleep(min(2**attempt,8))
    raise RuntimeError('Request failed')

def download_month(month, cache, url, headers):
    dest = cache / f'github-dc-{YEAR}-{month:02d}.csv'
    audit_path = dest.with_suffix('.audit.json')
    if dest.exists() and audit_path.exists():
        return dest, json.loads(audit_path.read_text())
    start = dt.date(YEAR, month, 1)
    end = dt.date(YEAR + (month == 12), month % 12 + 1, 1)
    declared = json.loads(request(RAW + 'monthly_bike_type.json')[0])
    expected = int(next(r['total_trips'] for r in declared if int(r['month']) == month))
    tmp = dest.with_suffix('.partial')
    prefix = None
    first_day = start
    if tmp.exists():
        prefix = pd.read_csv(tmp, dtype='string', on_bad_lines='skip')
        parsed = pd.to_datetime(prefix.started_at, format='mixed', errors='coerce')
        if parsed.notna().any():
            # Retain only fully downloaded days, then restart the final day.
            first_day = max(start, parsed.max().date())
            prefix = prefix[parsed.dt.date < first_day]
        else:
            prefix = None
    day_cache = cache / f'days-{YEAR}-{month:02d}'
    day_cache.mkdir(exist_ok=True)
    def day_frame(day):
        cached = day_cache / f'{day.isoformat()}.csv'
        if cached.exists():
            return pd.read_csv(cached, dtype='string')
        frames = []
        offset = 0
        while True:
            query = urllib.parse.urlencode([
                ('select', ','.join(COLS)), ('started_at', 'gte.' + day.isoformat()),
                ('started_at', 'lt.' + (day + dt.timedelta(days=1)).isoformat()),
                ('order', 'started_at.asc,ride_id.asc'), ('limit', '1000'), ('offset', str(offset))
            ])
            blob, _ = request(url + '/rest/v1/dc_records?' + query, {**headers, 'Accept': 'text/csv'})
            records = pd.read_csv(io.BytesIO(blob), dtype='string')
            frames.append(records)
            offset += len(records)
            if len(records) < 1000:
                break
        result = pd.concat(frames, ignore_index=True)
        result.to_csv(cached, index=False)
        print(f'{day.isoformat()}: {len(result):,} source rows', flush=True)
        return result
    days = [first_day + dt.timedelta(days=i) for i in range((end - first_day).days)]
    print(f'{start:%Y-%m}: resume by day, {len(prefix) if prefix is not None else 0:,} rows retained', flush=True)
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as executor:
        frames = list(executor.map(day_frame, days))
    if prefix is not None and len(prefix):
        frames.insert(0, prefix)
    combined = pd.concat(frames, ignore_index=True)
    if len(combined) != expected:
        raise ValueError(f'{start:%Y-%m}: {len(combined)} fetched rows != {expected} GitHub monthly rows')
    combined.to_csv(tmp, index=False)
    tmp.rename(dest)
    audit = {'month': start.strftime('%Y-%m'), 'fetched_rows': len(combined),
             'expected_rows': expected, 'count_source': 'GitHub monthly_bike_type.json',
             'csv_sha256': hashlib.sha256(dest.read_bytes()).hexdigest()}
    audit_path.write_text(json.dumps(audit, indent=2))
    print(f'{start:%Y-%m} complete: {len(combined):,} GitHub-linked dc_records', flush=True)
    return dest, audit

def main():
    parser=argparse.ArgumentParser(description=__doc__); parser.add_argument('--cache',type=Path,required=True);args=parser.parse_args()
    args.cache.mkdir(parents=True,exist_ok=True)
    text=request(RAW+'config.js')[0].decode()
    url=re.search(r'SUPABASE_URL\s*=\s*["\x27]([^"\x27]+)',text).group(1)
    key=re.search(r'SUPABASE_ANON_KEY\s*=\s*["\x27]([^"\x27]+)',text).group(1)
    headers={'apikey':key,'Authorization':'Bearer '+key,'Content-Type':'application/json'}
    daily=json.loads(request(url+'/rest/v1/rpc/get_daily_ridership',headers,b'{"p_station":null}')[0])
    stations=json.loads(request(url+'/rest/v1/rpc/list_stations',headers,b'{}')[0])
    rpc_total=sum(int(r['trips']) for r in daily if r['day'].startswith('2025-'))
    station_total=sum(int(r['total_trips']) for r in stations)
    print(f'GitHub daily RPC: {rpc_total:,}; station-list total: {station_total:,}.',flush=True)
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as executor:
        downloads=list(executor.map(lambda m:download_month(m,args.cache,url,headers),range(1,13)))
    frames=[pd.read_csv(path,dtype={'ride_id':'string','start_station_id':'string','start_station_name':'string'}) for path,_ in downloads]
    frame=pd.concat(frames,ignore_index=True);source_rows=len(frame);duplicates=int(frame.ride_id.duplicated().sum())
    # Preserve the current GitHub dataset; do not invent cleaning rules or resample.
    dates=pd.to_datetime(frame.started_at,errors='coerce',format='mixed')
    if dates.isna().any() or not dates.dt.year.eq(YEAR).all(): raise ValueError('Invalid date in API-filtered records')
    frame['day']=dates.dt.dayofyear.to_numpy()-1
    frame['start_lat']=pd.to_numeric(frame.start_lat,errors='coerce');frame['start_lng']=pd.to_numeric(frame.start_lng,errors='coerce')
    valid=frame.start_lat.between(-90,90)&frame.start_lng.between(-180,180)&~(frame.start_lat.eq(0)&frame.start_lng.eq(0))
    off=frame.start_station_id.isna()|frame.start_station_id.str.strip().eq('')
    name=frame.start_station_name.fillna('').str.strip();station_name=name.mask(name.eq(''),'(No station / dockless)')
    frame['name']=station_name;frame['kind']=np.where(off,'offstation','station')
    frame['location']='s:'+frame.start_station_id.fillna('').str.strip()
    grid=off&valid
    frame.loc[grid,'location']=('g:'+np.floor(frame.loc[grid,'start_lat']/.0015).astype(int).astype(str)+':'+np.floor(frame.loc[grid,'start_lng']/.002).astype(int).astype(str))
    frame.loc[grid,'name']='Off-station starts'
    # Retain unpositioned records in totals without inventing coordinates.
    frame.loc[~valid,'location']='u:'+station_name[~valid];frame.loc[~valid,'kind']='unmapped';frame.loc[~valid,['start_lat','start_lng']]=np.nan
    frame['bike']=np.where(frame.rideable_type.eq('electric_bike'),'electric','classic')
    positions=frame.groupby('location',sort=True).agg(name=('name','last'),kind=('kind','first'),lat=('start_lat','mean'),lng=('start_lng','mean')).reset_index()
    index=dict(zip(positions.location,positions.index))
    locations=[{'id':r.location,'name':r['name'],'kind':r.kind,'lat':round(float(r.lat),6) if pd.notna(r.lat) else None,'lng':round(float(r.lng),6) if pd.notna(r.lng) else None} for _,r in positions.iterrows()]
    counts=frame.groupby(['day','location','bike']).size().unstack('bike',fill_value=0).reset_index()
    for col in ['electric','classic']:
        if col not in counts: counts[col]=0
    rows=[[int(r.day),int(index[r.location]),int(r.electric),int(r.classic),0] for _,r in counts.iterrows()]
    total=sum(sum(r[2:]) for r in rows);assert total==source_rows
    all_days=frame.groupby('day').size().to_dict();mismatch=[]
    for r in daily:
        if not r['day'].startswith('2025-'): continue
        day=(dt.date.fromisoformat(r['day'])-dt.date(YEAR,1,1)).days
        if all_days.get(day,0)!=int(r['trips']): mismatch.append({'date':r['day'],'table':all_days.get(day,0),'rpc':int(r['trips'])})
    if mismatch: raise ValueError(f'Raw data and existing daily RPC differ: {mismatch[:5]}')
    days=[(dt.date(YEAR,1,1)+dt.timedelta(days=i)).isoformat() for i in range(365)]
    mapped=total-int((~valid).sum())
    meta={'total_trips':total,'source_rows':source_rows,'station_count':sum(l['kind']=='station' for l in locations),'offstation_trips':int(off.sum()),'unmapped_trips':int((~valid).sum()),'mapped_trips':mapped,'timezone':'America/New_York','coverage':'2025-01-01/2025-12-31',
          'sampling':{'fraction':.30,'method':'Proportional 30% sampling within each month, as described by the project owner.','applied_upstream':True,'sampled_again':False,'counts_scaled_to_population':False},
          'definition':'Sampled starts in the GitHub-linked dc_records table on recorded local dates in 2025. The upstream table defines the DC subset.',
          'reported_final_cleaned_size':1647259,'github_station_rpc_total':station_total,'github_daily_rpc_2025_total':rpc_total,'reported_size_difference':total-1647259,'duplicate_ride_ids_observed':duplicates,'duplicates_removed_here':0,
          'raw_coordinate_bounds':{'lat':[float(frame.start_lat.min()),float(frame.start_lat.max())],'lng':[float(frame.start_lng.min()),float(frame.start_lng.max())]},
          'row_fields':['day_index','location_index','electric_trips','classic_trips','other_trips'],
          'sources':{'repository':REPO,'configuration':REPO+'/blob/main/config.js','table':'public.dc_records','daily_rpc':'get_daily_ridership','station_rpc':'list_stations','external_trip_datasets':[]},'months':[audit for _,audit in downloads],'daily_rpc_mismatches':mismatch}
    data={'schema':1,'year':YEAR,'days':days,'locations':locations,'rows':rows,'meta':meta}
    site=ROOT/'dist' if (ROOT/'dist'/'index.html').exists() else ROOT
    output=site/'data';output.mkdir(parents=True,exist_ok=True)
    (output/'trips-2025.json').write_text(json.dumps(data,separators=(',',':'),allow_nan=False));(output/'audit.json').write_text(json.dumps(meta,indent=2,allow_nan=False))
    weather={r['day']:{k:r.get(k) for k in ['tavg_f','precip_in','snowfall_in']} for r in daily if r['day'].startswith('2025-')}
    (output/'weather-2025.json').write_text(json.dumps(weather,separators=(',',':')))
    print(f'Written {total:,} DC starts; {mapped:,} mapped; {len(locations)} locations; {duplicates} duplicate ride IDs observed.',flush=True)
if __name__=='__main__': main()
