import test from 'node:test';
import assert from 'node:assert/strict';
import {run,spec} from '../scripts/research-xhs-etf-momentum.mjs';
const history=prices=>({A:prices.map((p,i)=>({date:new Date(Date.UTC(2020,0,1+i)).toISOString().slice(0,10),open:p,close:p}))});
test('signal is prior close and gap fills at actual next open',()=>{
  const d=history([100,110,200,200,200]);const r=run(d,{lookback:1,frequency:'DAILY',costPct:0,mode:'PARALLEL',start:'2020-01-01',end:'2020-01-05'});
  assert.equal(r.trades[0].date,'2020-01-03');assert.equal(r.trades[0].price,200);assert.equal(r.metrics.terminal,spec.initialCapital);
});
test('roundtrip fees fully reduce terminal capital',()=>{
  const r=run(history([100,110,200,200,200]),{lookback:1,frequency:'DAILY',costPct:0.4,mode:'HOLD'});
  assert.ok(Math.abs(r.metrics.terminal-spec.initialCapital/1.002*0.998)<1e-7);
});
test('changing future data cannot alter earlier trades',()=>{
  const d=history([100,110,120,130,140,150]),d2=structuredClone(d);d2.A[5].open=1;d2.A[5].close=1;
  const opts={lookback:1,frequency:'DAILY',costPct:0,mode:'PARALLEL'};
  assert.deepEqual(run(d,opts).trades.filter(t=>t.date<'2020-01-06'),run(d2,opts).trades.filter(t=>t.date<'2020-01-06'));
});
test('nonpositive trend leaves cash untouched',()=>{
  const r=run(history([100,90,80,70,60]),{lookback:1,frequency:'DAILY',costPct:0.4,mode:'PARALLEL'});assert.equal(r.trades.length,0);assert.equal(r.metrics.terminal,spec.initialCapital);
});
test('missing trading date fails instead of silently intersecting',()=>{
  const d=history([100,110,120,130,140]);d.B=d.A.slice(1);assert.throws(()=>run(d,{lookback:1}),/Unaligned/);
});
