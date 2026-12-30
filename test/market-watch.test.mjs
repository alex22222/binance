import assert from 'node:assert/strict';
import test from 'node:test';
import { buildMarketWatch } from '../src/market-overview.mjs';
const now=new Date('2026-12-03T05:00:00Z');
function fixture(){
 const symbols=['SPY','QQQ','^VIX','^TNX','CL=F','BZ=F'];
 const prices=[738.86,666.26,18.38,5.076,87,92.52];
 return {status:'PARTIAL',generatedAt:'2026-12-03T04:59:00Z',stale:false,assets:symbols.map((symbol,i)=>({symbol,price:prices[i],status:'OK',stale:false,returnsSynchronized:true,asOf:'2026-12-02T21:00:00Z',fetchedAt:'2026-12-03T04:59:00Z',change5d:i===2?-35:3,change5dBp:i===3?25:null})),signals:['SPY','QQQ'].map(symbol=>({symbol,status:'OK',modelOnly:true,asOf:'2026-12-02T14:30:00Z',direction20:'UP',direction60:'DOWN',direction200:'DOWN'}))};
}
test('macro observations show only current oil, yields and volatility with their own units',()=>{
 const v=buildMarketWatch(fixture(),{now});
 assert.deepEqual(v.factors.map(f=>f.key),['oil','yield','vix']);
 assert.match(v.assessment,/SPY.*QQQ.*20 日均线/);
 assert.match(v.factors.find(r=>r.key==='yield').value,/5.076%/);
 assert.match(v.factors.find(r=>r.key==='yield').change,/25.0.*基点/);
 assert.match(v.factors.find(r=>r.key==='oil').value,/美元\/桶/);
 assert.match(v.factors.find(r=>r.key==='vix').change,/-35.00%/);
 assert.doesNotMatch(JSON.stringify(v),/视频|作者|警戒|反转|xhslink|会期|决议/);
});
test('missing, failed, stale, cached or future evidence cannot support a combined reading',()=>{
 for(const update of [{status:'CACHED'},{stale:true},{price:null},{asOf:'2026-12-04T21:00:00Z'},{fetchedAt:'2026-12-03T03:00:00Z'}]){
  const m=fixture();Object.assign(m.assets.find(a=>a.symbol==='^TNX'),update);
  const v=buildMarketWatch(m,{now});assert.equal(v.factors.find(f=>f.key==='yield').status,'UNVERIFIED');assert.equal(v.assessment,'');
 }
 const m=fixture();m.status='FAILED';assert.ok(buildMarketWatch(m,{now}).factors.every(f=>f.status==='UNVERIFIED'));
});
test('expired snapshots retain no dated commentary or current-looking readings',()=>{
 const v=buildMarketWatch(fixture(),{now:new Date('2026-12-11T05:00:00Z')});
 assert.ok(v.factors.every(f=>f.value==='—' && f.change==='未核实'));
 assert.equal(v.assessment,'');assert.equal(v.event,undefined);assert.equal(v.source,undefined);
});
test('combined declines reflect actual five-day moves at any yield level and require aligned closed-day trends',()=>{
 const m=fixture();for(const s of m.signals){s.direction60='UP';s.direction200='UP';}
 for(const a of m.assets){if(['^VIX','CL=F','BZ=F'].includes(a.symbol))a.change5d=-3;if(a.symbol==='^TNX')a.change5dBp=-10;}
 assert.match(buildMarketWatch(m,{now}).assessment,/60 日.*200 日.*均回落/);
 const brent=m.assets.find(a=>a.symbol==='BZ=F');brent.change5d=0;
 assert.doesNotMatch(buildMarketWatch(m,{now}).assessment,/均回落/);
 brent.change5d=-3;m.signals[1].asOf='2026-12-01T14:30:00Z';assert.equal(buildMarketWatch(m,{now}).assessment,'');
});

test('stale observations retain their original timestamps while one missing oil benchmark blocks the combined oil condition',()=>{
 const m=fixture();const original=m.assets.find(a=>a.symbol==='^TNX');original.status='CACHED';
 const v=buildMarketWatch(m,{now});assert.equal(v.factors.find(f=>f.key==='yield').asOf,original.asOf);
 m.assets=m.assets.filter(a=>a.symbol!=='BZ=F');assert.equal(buildMarketWatch(m,{now}).factors[0].status,'UNVERIFIED');
});
