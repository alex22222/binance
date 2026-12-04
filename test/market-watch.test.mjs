import assert from 'node:assert/strict';
import test from 'node:test';
import { buildMarketWatch } from '../src/market-overview.mjs';
const now=new Date('2026-12-03T05:00:00Z');
function fixture(){
 const symbols=['SPY','QQQ','^VIX','^TNX','CL=F','BZ=F'];
 const prices=[738.86,666.26,18.38,5.076,87,92.52];
 return {status:'PARTIAL',generatedAt:'2026-12-03T04:59:00Z',stale:false,assets:symbols.map((symbol,i)=>({symbol,price:prices[i],status:'OK',stale:false,returnsSynchronized:true,asOf:'2026-12-02T21:00:00Z',fetchedAt:'2026-12-03T04:59:00Z',change5d:i===2?-35:3,change5dBp:i===3?25:null})),signals:['SPY','QQQ'].map(symbol=>({symbol,status:'OK',modelOnly:true,asOf:'2026-12-02T14:30:00Z',direction20:'UP',direction60:'DOWN',direction200:'DOWN'}))};
}
test('video factors expose yield in percent and basis points, oil in dollars per barrel and the official Beijing event time',()=>{
 const v=buildMarketWatch(fixture(),{now});
 assert.equal(v.factors.length,4);assert.match(v.assessment.label,/反弹.*反转待确认/);
 assert.match(v.factors.find(r=>r.key==='yield').value,/5.076%/);
 assert.match(v.factors.find(r=>r.key==='yield').change,/25.0.*基点/);
 assert.match(v.factors.find(r=>r.key==='oil').value,/美元\/桶/);
 assert.equal(v.event.scheduledAt,'2026-12-09T19:00:00.000Z');
 assert.equal(v.event.phase,'UPCOMING');assert.match(v.event.note,/作者.*未核实/);
});
test('a VIX fall alone never establishes reversal; all missing, failed, stale, cached or future evidence stays unverified',()=>{
 for(const update of [{status:'CACHED'},{stale:true},{price:null},{asOf:'2026-12-04T21:00:00Z'},{fetchedAt:'2026-12-03T03:00:00Z'}]){
  const m=fixture();Object.assign(m.assets.find(a=>a.symbol==='^TNX'),update);
  const v=buildMarketWatch(m,{now});assert.equal(v.factors.find(f=>f.key==='yield').status,'UNVERIFIED');assert.doesNotMatch(v.assessment.label,/反转证据增加/);
 }
 const m=fixture();m.status='FAILED';assert.ok(buildMarketWatch(m,{now}).factors.slice(0,3).every(f=>f.status==='UNVERIFIED'));
});
test('expired policy dates do not remain upcoming or fabricate a policy decision',()=>{
 const v=buildMarketWatch(fixture(),{now:new Date('2026-12-11T05:00:00Z')});assert.equal(v.event.phase,'REVIEW_REQUIRED');assert.match(v.event.label,/待复核/);
});
test('a more constructive label requires aligned closed-day index trends and all macro confirmations',()=>{
 const m=fixture();for(const s of m.signals){s.direction60='UP';s.direction200='UP';}
 for(const a of m.assets){if(['^VIX','CL=F','BZ=F'].includes(a.symbol))a.change5d=-3;if(a.symbol==='^TNX'){a.price=4.7;a.change5dBp=-10;}}
 assert.equal(buildMarketWatch(m,{now}).assessment.label,'反转证据增加');
 m.signals[1].asOf='2026-12-01T14:30:00Z';assert.doesNotMatch(buildMarketWatch(m,{now}).assessment.label,/反转证据增加/);
});

test('stale observations retain their original timestamps while one missing oil benchmark blocks the combined oil condition',()=>{
 const m=fixture();const original=m.assets.find(a=>a.symbol==='^TNX');original.status='CACHED';
 const v=buildMarketWatch(m,{now});assert.equal(v.factors.find(f=>f.key==='yield').asOf,original.asOf);
 m.assets=m.assets.filter(a=>a.symbol!=='BZ=F');assert.equal(buildMarketWatch(m,{now}).factors[0].status,'UNVERIFIED');
});
