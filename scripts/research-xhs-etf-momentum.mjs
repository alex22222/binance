// Offline mechanism diagnostic. Different universe from the Xiaohongshu post.
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { parseTurtleHistory } from './research-turtle-eight-etf.mjs';

export const spec = {
  symbols: ['SPY','QQQ','IWM','EFA','EEM','TLT','GLD','DBC'],
  cutoff: '2026-11-13', initialCapital: 100000,
  lookbacks: [20,60,120], frequencies: ['DAILY','WEEKLY','MONTHLY'],
  modes: ['PARALLEL','TOP1'], roundtripCostsPct: [0.1,0.4,0.8],
  periods: { full:['2007-01-01','2026-11-13'], crisis:['2007-01-01','2009-12-31'], decade:['2010-01-01','2019-12-31'], post2020:['2020-02-12','2026-11-13'], year2022:['2022-01-01','2022-12-31'] },
  main: { lookback:60, frequency:'WEEKLY', costPct:0.4 },
  rule: 'Prior completed adjusted close / adjusted close L sessions earlier - 1 > 0. Next observed session open. No shorting or leverage.',
  parallel: 'Eight independent initial equal-capital sleeves; positive trend buys available sleeve cash; negative or zero trend exits; no transfers or rebalancing between sleeves. EntryFraction=0.5 retains half sleeve equity at each entry; weights subsequently drift.',
  top1: 'One shared account; highest positive prior momentum; next-open sell then buy. Ties use frozen symbol order.',
  accounting: 'Buy fee inside available budget, quantity=budget/(price*(1+sideRate)); sell proceeds=quantity*price*(1-sideRate); roundtripPct/200 sideRate. Cash earns zero. No fixed minimum or gas fee. EOD market value, terminal liquidation separately charged. No stop-loss.',
  limitations: ['Not original six-China-ETF replication','USD underlying ETFs, no China premiums, FX or token basis','Current-vintage adjusted OHLC, not point-in-time corporate actions','Prior frozen Yahoo files reused, not independently redownloaded','Known historical periods, no untouched out-of-sample','Existing survivor pool has five correlated equity exposures','Daily close drawdown excludes intraday account troughs','Costs are assumptions, not current broker or token quotes'],
  automaticTradingEligible:false
};
const hash = x => createHash('sha256').update(x).digest('hex');
const avg = x => x.reduce((a,b)=>a+b,0)/x.length;
const isoWeek = d => { const t=new Date(d+'T00:00:00Z'); t.setUTCDate(t.getUTCDate()-((t.getUTCDay()+6)%7)); return t.toISOString().slice(0,10); };

export function run(data, {lookback=60,frequency='WEEKLY',costPct=0.4,mode='PARALLEL',entryFraction=1,start='2007-01-01',end=spec.cutoff}={}) {
  const symbols=Object.keys(data), dates=data[symbols[0]].map(b=>b.date);
  if (!symbols.length || !['PARALLEL','TOP1','HOLD'].includes(mode) || !['DAILY','WEEKLY','MONTHLY'].includes(frequency) || !(lookback>0) || !(costPct>=0&&costPct<100) || !(entryFraction>0&&entryFraction<=1)) throw Error('Invalid settings');
  for(const s of symbols) if(JSON.stringify(data[s].map(b=>b.date))!==JSON.stringify(dates)) throw Error('Unaligned dates: '+s);
  const sleeves=Array.from({length:mode==='TOP1'?1:symbols.length},()=>({cash:spec.initialCapital/(mode==='TOP1'?1:symbols.length),symbol:null,qty:0}));
  const trades=[],curve=[],rate=costPct/200; let key=null;
  const price=(s,i,f)=>data[s][i][f];
  const value=(p,i,f)=>p.cash+(p.symbol?p.qty*price(p.symbol,i,f):0);
  const trade=(p,k,i,target)=>{
    if(p.symbol===target) return;
    if(p.symbol){const gross=p.qty*price(p.symbol,i,'open'),fee=gross*rate; p.cash+=gross-fee; trades.push({date:dates[i],signalDate:dates[i-1],sleeve:k,side:'SELL',symbol:p.symbol,qty:p.qty,price:price(p.symbol,i,'open'),fee,cashAfter:p.cash});p.symbol=null;p.qty=0;}
    if(target){const budget=p.cash*entryFraction,px=price(target,i,'open'),qty=budget/(px*(1+rate)),fee=qty*px*rate;p.cash-=budget;p.symbol=target;p.qty=qty;trades.push({date:dates[i],signalDate:dates[i-1],sleeve:k,side:'BUY',symbol:target,qty,price:px,fee,cashAfter:p.cash});}
  };
  for(let i=lookback+1;i<dates.length;i++){
    const date=dates[i];if(date<start||date>end)continue;
    const nextKey=frequency==='DAILY'?date:frequency==='WEEKLY'?isoWeek(date):date.slice(0,7);
    if(nextKey!==key){
      const mom=Object.fromEntries(symbols.map(s=>[s,price(s,i-1,'close')/price(s,i-1-lookback,'close')-1]));
      if(mode==='TOP1'){const best=symbols.filter(s=>mom[s]>0).sort((a,b)=>mom[b]-mom[a]||symbols.indexOf(a)-symbols.indexOf(b))[0]??null;trade(sleeves[0],0,i,best);}
      else symbols.forEach((s,k)=>trade(sleeves[k],k,i,mode==='HOLD'||mom[s]>0?s:null));
      key=nextKey;
    }
    const equity=sleeves.reduce((v,p)=>v+value(p,i,'close'),0), cash=sleeves.reduce((v,p)=>v+p.cash,0);
    if(!Number.isFinite(equity)||equity<=0||sleeves.some(p=>p.cash< -1e-6))throw Error('Accounting failure');
    curve.push({date,equity,cash,exposure:1-cash/equity});
  }
  if(!curve.length)throw Error('Empty window');
  const li=dates.indexOf(curve.at(-1).date);
  for(const [k,p] of sleeves.entries()) if(p.symbol){const px=price(p.symbol,li,'close'),gross=p.qty*px,fee=gross*rate;p.cash+=gross-fee;trades.push({date:dates[li],sleeve:k,side:'SELL',symbol:p.symbol,qty:p.qty,price:px,fee,cashAfter:p.cash,terminal:true});p.symbol=null;p.qty=0;}
  const terminal=sleeves.reduce((v,p)=>v+p.cash,0);curve.at(-1).equity=terminal;
  let peak=spec.initialCapital,dd=0,prior=spec.initialCapital;const rets=[];
  for(const b of curve){peak=Math.max(peak,b.equity);dd=Math.max(dd,1-b.equity/peak);rets.push(b.equity/prior-1);prior=b.equity;}
  const years=(Date.parse(curve.at(-1).date)-Date.parse(curve[0].date))/86400000/365.2425;
  const mu=avg(rets),vol=Math.sqrt(rets.reduce((v,r)=>v+(r-mu)**2,0)/(rets.length-1)*252);
  return {settings:{lookback,frequency,costPct,mode,entryFraction,start,end},metrics:{first:curve[0].date,last:curve.at(-1).date,cagrPct:100*((terminal/spec.initialCapital)**(1/years)-1),maxDrawdownPct:dd*100,annualVolPct:vol*100,sharpeZeroCash:mu*252/vol,averageExposurePct:avg(curve.map(b=>b.exposure))*100,totalCost:trades.reduce((v,t)=>v+t.fee,0),orders:trades.length,terminal},curve,trades};
}

export async function main(destination){
  const dir=resolve(destination),data={},sources=[];
  await mkdir(dir,{recursive:true});
  for(const s of spec.symbols){const path=resolve('state/research/turtle-eight-etf-2026-11-15/raw',s+'.json'),raw=await readFile(path,'utf8');data[s]=parseTurtleHistory(raw,s,spec.cutoff);sources.push({symbol:s,path,sha256:hash(raw),first:data[s][0].date,last:data[s].at(-1).date,rows:data[s].length});}
  // Require exact shared calendar after the latest inception; never silently drop holes.
  const first=Object.values(data).map(a=>a[0].date).sort().at(-1);
  for(const s of spec.symbols)data[s]=data[s].filter(b=>b.date>=first);
  const matrix=[],selected=[];
  for(const [period,[start,end]] of Object.entries(spec.periods))for(const costPct of spec.roundtripCostsPct){
    for(const mode of spec.modes)for(const lookback of spec.lookbacks)for(const frequency of spec.frequencies){
      const result=run(data,{start,end,costPct,mode,lookback,frequency});const id=[period,mode,lookback,frequency,costPct].join('-');matrix.push({id,period,...result.settings,...result.metrics});
      if(lookback===spec.main.lookback&&frequency===spec.main.frequency&&costPct===spec.main.costPct){selected.push({id,...result});}
    }
    for(const mode of ['HOLD','PARALLEL'])for(const entryFraction of [0.5,1]){
      if(mode==='PARALLEL'&&entryFraction===1)continue;
      const result=run(data,{start,end,costPct,mode,entryFraction,...{lookback:60,frequency:'WEEKLY'}});const id=[period,mode,'fraction'+entryFraction,costPct].join('-');matrix.push({id,period,...result.settings,...result.metrics});
      if(costPct===spec.main.costPct)selected.push({id,...result});
    }
  }
  const checks={replayedOrders:0,replayedDays:0};
  // Independent journal replay: reconstruct quantities and cash and reconcile every selected daily NAV.
  for(const result of selected){const n=result.settings.mode==='TOP1'?1:spec.symbols.length,cash=Array(n).fill(spec.initialCapital/n),qty=Array.from({length:n},()=>({})),byDate=new Map();for(const t of result.trades){const a=byDate.get(t.date)||[];a.push(t);byDate.set(t.date,a);if(t.signalDate&&!(t.signalDate<t.date))throw Error('Signal ordering');}
    const bars=Object.fromEntries(spec.symbols.map(s=>[s,new Map(data[s].map(b=>[b.date,b]))]));
    for(const day of result.curve){for(const t of byDate.get(day.date)||[]){const expected=bars[t.symbol].get(day.date)[t.terminal?'close':'open'];if(Math.abs(t.price-expected)>1e-9)throw Error('Fill mismatch');cash[t.sleeve]+=(t.side==='BUY'?-1:1)*t.qty*t.price-t.fee;qty[t.sleeve][t.symbol]=(qty[t.sleeve][t.symbol]||0)+(t.side==='BUY'?1:-1)*t.qty;if(Math.abs(cash[t.sleeve]-t.cashAfter)>1e-6||cash[t.sleeve]< -1e-6)throw Error('Cash mismatch');checks.replayedOrders++;}
      const e=cash.reduce((v,c)=>v+c,0)+qty.reduce((v,q)=>v+Object.entries(q).reduce((w,[s,n])=>w+n*bars[s].get(day.date).close,0),0);if(Math.abs(e-day.equity)>1e-5)throw Error('NAV mismatch');checks.replayedDays++;}
  }
  const code=await readFile(fileURLToPath(import.meta.url),'utf8');
  await writeFile(resolve(dir,'specification.json'),JSON.stringify(spec,null,2),{flag:'wx'});
  await writeFile(resolve(dir,'summary.json'),JSON.stringify({matrix,checks,automaticTradingEligible:false},null,2),{flag:'wx'});
  await writeFile(resolve(dir,'selected-ledgers.json'),JSON.stringify(selected),{flag:'wx'});
  await writeFile(resolve(dir,'manifest.json'),JSON.stringify({generatedAt:new Date().toISOString(),codeSha256:hash(code),sources,checks,originalStrategyReplicated:false},null,2),{flag:'wx'});
  console.log(JSON.stringify({runs:matrix.length,checks,main:matrix.filter(r=>r.costPct===0.4&&r.lookback===60&&r.frequency==='WEEKLY').map(({id,cagrPct,maxDrawdownPct,averageExposurePct,orders})=>({id,cagrPct,maxDrawdownPct,averageExposurePct,orders}))},null,2));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)await main(process.argv[2]);
