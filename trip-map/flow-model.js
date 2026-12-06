/* Shared event aggregation for starts, returns and signed net flow. */
(function(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CabiFlow = api;
})(typeof window !== 'undefined' ? window : this, function() {
  'use strict';
  const monthStarts = [0,31,59,90,120,151,181,212,243,273,304,334,365];
  const monthForDay = day => monthStarts.findIndex((v,i) => i < 12 && day >= v && day < monthStarts[i+1]);
  const value = (counts,bike='all') => bike === 'electric' ? counts[0] : bike === 'classic' ? counts[1] : counts.reduce((a,b)=>a+b,0);
  const magnitude = counts => Math.max(Math.abs(value(counts)), ...counts.map(Math.abs));
  function aggregate(data,n) {
    const result = {daily:Array.from({length:365},()=>[0,0,0]),monthly:Array.from({length:12},()=>[0,0,0]),
      byDay:Array.from({length:365},()=>[]),byMonth:Array.from({length:12},()=>Array.from({length:n},()=>[0,0,0])),maxDay:1,maxMonth:1};
    let total=0;
    for (const row of data.rows) {
      const [day,loc,...counts]=row;
      if (!Number.isInteger(day)||day<0||day>364||!Number.isInteger(loc)||loc<0||loc>=n||counts.length!==3||counts.some(v=>!Number.isInteger(v)||v<0)) throw new Error('Invalid recorded event count.');
      const month=monthForDay(day);
      result.byDay[day].push(row);
      counts.forEach((c,b)=>{result.daily[day][b]+=c;result.monthly[month][b]+=c;result.byMonth[month][loc][b]+=c;});
      total+=value(counts);
    }
    if (total!==data.meta.total_trips) throw new Error('Recorded event total does not reconcile.');
    for (const rows of result.byDay) for (const row of rows) result.maxDay=Math.max(result.maxDay,magnitude(row.slice(2)));
    for (const month of result.byMonth) for (const c of month) result.maxMonth=Math.max(result.maxMonth,magnitude(c));
    return result;
  }
  function periodCounts(series,mode,day,n) {
    if (mode==='month') return series.byMonth[monthForDay(day)];
    const counts=Array.from({length:n},()=>[0,0,0]);
    for (const row of series.byDay[day]) row.slice(2).forEach((c,b)=>counts[row[1]][b]+=c);
    return counts;
  }
  function build(starts,returns) {
    if (starts.schema!==1||returns.schema!==1||starts.days.length!==365||JSON.stringify(starts.days)!==JSON.stringify(returns.days)) throw new Error('Start/return event dates do not match.');
    if (starts.locations.some((s,i)=>s.id!==returns.locations[i]?.id)) throw new Error('Start/return locations do not match.');
    const n=returns.locations.length;
    const from=aggregate(starts,n),to=aggregate(returns,n);
    const subtract=(a,b)=>a.map((v,i)=>v-b[i]);
    const net={daily:to.daily.map((c,i)=>subtract(c,from.daily[i])),monthly:to.monthly.map((c,i)=>subtract(c,from.monthly[i])),
      byMonth:to.byMonth.map((m,i)=>m.map((c,j)=>subtract(c,from.byMonth[i][j]))),byDay:[],maxDay:1,maxMonth:1};
    for (let day=0;day<365;day++) {
      const a=periodCounts(from,'day',day,n),b=periodCounts(to,'day',day,n),rows=[];
      for (let loc=0;loc<n;loc++) {
        const c=subtract(b[loc],a[loc]);
        if(c.some(v=>v!==0))rows.push([day,loc,...c]);
        net.maxDay=Math.max(net.maxDay,magnitude(c));
      }
      net.byDay.push(rows);
    }
    for (const m of net.byMonth) for (const c of m) net.maxMonth=Math.max(net.maxMonth,magnitude(c));
    return {starts:from,returns:to,net,locations:returns.locations};
  }
  return {build,periodCounts,value,monthForDay};
});
