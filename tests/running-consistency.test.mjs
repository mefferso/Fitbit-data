import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {buildSpine,bucketFor,prepRun,returnEpisodes,addBaselines,matchRuns,continuous} from '../docs/v2/js/running-consistency.mjs';
const day=86400000;
const date=d=>new Date(Date.UTC(2026,0,1)+d*day).toISOString();
const row=(d,i=d)=>({runId:String(i),startTime:date(d),date:date(d).slice(0,10),source:'garmin',activeSeconds:2400,distanceMiles:4,averageHeartRate:150});
test('elapsed (not calendar) gaps, exact boundaries, duplicate IDs and interrupted return stages',()=>{
 const {runs,qc}=buildSpine([row(7),row(0),row(2),row(8),row(13),row(13),{runId:'bad'}]);
 assert.deepEqual(runs.map(x=>x.gapDays),[null,2,5,1,5]);
 assert.equal(qc.duplicate,1);assert.equal(qc.invalid,1);
 assert.deepEqual([.9,1,3,5,8,15].map(bucketFor),['<1','1–2','3–4','5–7','8–14','15+']);
 assert.deepEqual(returnEpisodes(runs)[0].stages.map(x=>x?.runId??null),['2','7','8',null]);
});
test('real Garmin case: interval duration, aligned HR/windows, and missing values',()=>{
 const index=JSON.parse(readFileSync(new URL('../docs/data/run-index.json',import.meta.url)));
 const {runs}=buildSpine(index.runs);
 const r=runs.find(x=>x.runId==='garmin-25269470727');
 assert.ok(Math.abs(r.gapDays-6.678)<.001);
 const d=JSON.parse(readFileSync(new URL('../docs/'+r.detailFile,import.meta.url)));
 const p=prepRun(r,d);
 assert.equal(p.metrics.pace,639);assert.equal(p.weather.solar,332.7);
 assert.ok(p.windows.early.coverage>=.8);assert.ok(p.windows.late.efficiency>0);
 assert.ok(p.trace[10].cadence>100);assert.equal(p.metrics.rpe,null);
 assert.equal(prepRun(r,{}).metrics.steadyEfficiency,null);
});
test('sparse estimates never masquerade as adjusted effects',()=>{
 const data=addBaselines(buildSpine([row(0),row(2),row(4),row(6),row(13)]).runs.map(x=>prepRun(x,{})));
 assert.equal(data[0].baseline,null);
 assert.equal(matchRuns(data,'efficiency').effect,null);
 assert.equal(continuous(data,'efficiency'),null);
});
test('continuous sensitivity uses one device with sufficient gaps and deterministic time-block resampling',()=>{
 const rows=Array.from({length:65},(_,i)=>{const g=i%7+1;return {device:'fitbit',gapDays:g,t:Date.parse(date(i*5)),metrics:{pace:600+15*Math.log2(g)}};});
 const s=continuous(rows,'pace');
 assert.equal(s.n,65);
 assert.ok(Math.abs(s.slope-15)<1e-8);
 assert.ok(s.interval.every(v=>Math.abs(v-15)<1e-8));
 assert.deepEqual(s,continuous(rows,'pace'));
});
test('same device, documented context and weather rules prevent fake pairs',()=>{
 const a={...row(50),t:Date.parse(date(50)),device:'garmin',gapDays:6,baseline:1,recentMiles:12,intent:'easy',routeId:'a',sensor:'chest',metrics:{efficiency:.9},weather:{temp:60,dew:50,solar:100,wind:2}};
 const b={...a,...row(52),t:Date.parse(date(52)),device:'garmin',gapDays:2,metrics:{efficiency:1}};
 assert.ok(Math.abs(matchRuns([a,b],'efficiency').pairs[0].delta+10)<1e-9);
 assert.equal(matchRuns([a,{...b,weather:{...b.weather,temp:74}}],'efficiency').n,0);
 assert.equal(matchRuns([a,{...b,device:'fitbit'}],'efficiency').n,0);
 assert.equal(matchRuns([a,{...b,routeId:'b'}],'efficiency').n,0);
});
