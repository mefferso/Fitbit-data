import {readFileSync,existsSync} from 'node:fs';
import {inflateSync} from 'node:zlib';
import {buildSpine,prepRun,addBaselines,returnEpisodes,matchRuns,continuous,summarize,median,bucketFor} from '../docs/v2/js/running-consistency.mjs';
const base=new URL('../docs/',import.meta.url);
const read=path=>JSON.parse(readFileSync(new URL(path,base),'utf8'));
const data=read('data/run-index.json');
const audit=buildSpine(data.runs);
const runs=addBaselines(audit.runs.map(r=>prepRun(r,r.detailFile&&existsSync(new URL(r.detailFile,base))?read(r.detailFile):{})));
const metrics=['pace','avgHr','peakHr','efficiency','steadyEfficiency','earlyEffect','drift','hrr1','hrr2','cadence','contact','stride','oscillation','ratio','power','aerobicTE','anaerobicTE','load','rpe'];
const compareIds=['garmin-25200726500','garmin-25269470727'];
const rounded=(x,d=2)=>typeof x==='number'?+x.toFixed(d):x;
const relaxed=(rows,k)=>{const r=matchRuns(rows,k,{maxTemp:10,maxDew:10,maxSolar:250,maxWind:5,matchDuration:false});return {exposed:r.exposed,pairs:r.n,effect:r.effect};};
const stats=(set,k)=>summarize(set,k).map(({bucket,n,median})=>[bucket,n,rounded(median)]);
const cases=runs.filter(r=>compareIds.includes(r.runId)).map(r=>{
 const d=read(r.detailFile);
 return {date:r.date,gap:rounded(r.gapDays,4),activeSeconds:r.activeSeconds,elapsedSeconds:r.elapsedSeconds,distance:r.distanceMiles,ascentM:d.garminSessionTotals?.ascentM,weather:r.weather,
 metrics:Object.fromEntries(Object.entries(r.metrics).map(([k,v])=>[k,rounded(v,4)])),wholeRunDrift:d.aerobicDecoupling?.percent,
 recoverySource:r.recoverySource,recovery:{one:d.heartRateRecovery?.minute1Source,two:d.heartRateRecovery?.minute2Source},qc:r.telemetryQC,
 windows:Object.fromEntries(Object.entries(r.windows).map(([k,w])=>[k,Object.fromEntries(Object.entries(w??{}).map(([k,v])=>[k,rounded(v,4)]))]))
 };
});
const epi=returnEpisodes(runs);
const session=epi.map(e=>e.stages.map(r=>r?{date:r.date,device:r.device,steady:rounded(r.metrics.steadyEfficiency),baseline:rounded(r.baseline),
 delta:r.baseline&&r.metrics.steadyEfficiency?rounded(100*(r.metrics.steadyEfficiency/r.baseline-1)):null}:null));
const stageSummary=[0,1,2,3].map(i=>{
 const m=session.map(s=>s[i]).filter(Boolean),dev=m.filter(r=>r.delta!==null);
 const paired=session.filter(s=>s[i]?.delta!=null&&s[1]?.delta!=null);
 return {observed:m.length,steady:m.filter(r=>r.steady!==null).length,comparable:dev.length,medianVsBaseline:median(dev.map(r=>r.delta)),pairedN:paired.length,medianPairedChange:median(paired.map(s=>s[i].delta-s[1].delta))};
});
const raw=readFileSync(new URL('v2/mapmyrun-archive.js',base),'utf8').match(/archiveCompressed = '([^']+)'/)[1];
const archive=JSON.parse(inflateSync(Buffer.from(raw,'base64')));
const aa=archive.map(([date,dist,seconds,id,q])=>({date:"20"+date.slice(0,2)+"-"+date.slice(2,4)+"-"+date.slice(4),pace:q!=="r"&&dist>0&&seconds>0?seconds/(dist/1000):null})).filter(r=>Number.isFinite(Date.parse(r.date))).sort((a,b)=>a.date.localeCompare(b.date));
const archiveRows=aa.map((r,i)=>{const p=aa[i-1];return {...r,gap:p?(Date.parse(r.date)-Date.parse(p.date))/86400000:null};});
const archiveB=['<1','1–2','3–4','5–7','8–14','15+'].map(b=>{
 const x=archiveRows.filter(r=>bucketFor(r.gap)===b&&r.pace!==null);
 return [b,x.length,rounded(median(x.map(r=>r.pace)))];
});
const output={sourceDate:data.generatedAt,spine:{raw:data.runs.length,canonical:runs.length,sources:Object.fromEntries(['garmin','fitbit'].map(d=>[d,runs.filter(r=>r.device===d).length])),qc:audit.qc,excluded:audit.excluded.map(r=>r.date),dateRange:[runs[0]?.date,runs.at(-1)?.date],gaps:summarize(runs.map(r=>({...r,metrics:{gap:r.gapDays}})),'gap').map(x=>[x.bucket,x.n])},
 metrics:Object.fromEntries(metrics.map(k=>{const matched=matchRuns(runs,k);return [k,{n:runs.filter(x=>x.metrics[k]!==null).length,buckets:stats(runs,k),fitbit:stats(runs.filter(r=>r.device==='fitbit'),k),garmin:stats(runs.filter(r=>r.device==='garmin'),k),continuous:continuous(runs,k),excludingCase:continuous(runs.filter(r=>!compareIds.includes(r.runId)),k),recent:continuous(runs.filter(r=>r.date>="2026-08-21"),k),relaxedMatch:relaxed(runs,k),match:{eligible:matched.eligible,exposed:matched.exposed,pairs:matched.n,effect:matched.effect,interval:matched.interval}}];})),
 episodes:{count:epi.length,gaps:epi.map(e=>rounded(e.gapDays)),stageSummary,session},case:cases,
 mapmyrun:{raw:archive.length,usable:aa.filter(x=>x.pace!==null).length,buckets:archiveB}};
console.log(JSON.stringify(output,null,2));
