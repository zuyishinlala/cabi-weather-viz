/* Small hand-computed cases protect signs, event dates, bike filters and scale. */
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const F=require(fs.existsSync(path.join(__dirname,'../dist/flow-model.js'))?'../dist/flow-model.js':'../flow-model.js');
const days=Array.from({length:365},(_,i)=>new Date(Date.UTC(2025,0,i+1)).toISOString().slice(0,10));
const a={schema:1,days,locations:[{id:'s:A'},{id:'s:B'}],rows:[[0,0,3,1,0],[1,1,0,2,0]],meta:{total_trips:6}};
const b={schema:1,days,locations:[{id:'s:A'},{id:'s:B'},{id:'s:C'}],rows:[[0,1,2,0,0],[1,0,1,1,0],[1,2,0,2,0]],meta:{total_trips:6}};
const m=F.build(a,b);
assert.deepEqual(F.periodCounts(m.net,'day',0,3),[[-3,-1,0],[2,0,0],[0,0,0]]);
assert.deepEqual(F.periodCounts(m.net,'day',1,3),[[1,1,0],[0,-2,0],[0,2,0]]);
assert.deepEqual(F.periodCounts(m.net,'month',0,3),[[-2,0,0],[2,-2,0],[0,2,0]]);
assert.equal(F.value(m.net.byMonth[0][1]),0);
assert.equal(F.value(m.net.byMonth[0][1],'electric'),2);
assert.equal(F.value(m.net.byMonth[0][1],'classic'),-2);
assert.deepEqual(m.net.daily.slice(0,2),[[-1,-1,0],[1,1,0]]);
assert.equal(m.net.maxDay,4);
assert.equal(m.net.maxMonth,2); // Nonzero bike-specific flows even when combined net is zero.
assert.throws(()=>F.build(a,{...b,meta:{total_trips:7}}),/reconcile/);
assert.throws(()=>F.build(a,{...b,locations:[{id:'s:X'},...b.locations.slice(1)]}),/locations/);
console.log('Flow checks passed: signed flow, midnight event dates, bike filters, zero totals and scale.');
