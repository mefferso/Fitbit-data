const DAY=86400000, MIN=60000, MI=1609.344;
const n=v=>typeof v==='number'&&Number.isFinite(v)?v:null;
const valid=(v,lo,hi)=>n(v)!==null&&v>=lo&&v<=hi;
const avg=a=>a.length?a.reduce((s,v)=>s+v,0)/a.length:null;
export const median=a=>{const s=a.filter(v=>n(v)!==null).sort((x,y)=>x-y);return s.length?(s[(s.length-1)>>1]+s[s.length>>1])/2:null;};
const time=v=>typeof v==='string'&&/T.*(?:Z|[+-]\d\d:\d\d)$/.test(v)?Date.parse(v):NaN;
const get=(o,k)=>n(o?.[k]);
const dynamics={cadence:['cadenceSpm',60,260],contact:['groundContactMs',100,550],stride:['strideLengthM',.2,3],oscillation:['verticalOscillationCm',1,25],ratio:['verticalRatioPct',1,30],power:['powerWatts',20,850]};
const metrics={
 pace:['Average pace','s/mi',false],avgHr:['Average heart rate','bpm'],peakHr:['Peak heart rate','bpm'],
 efficiency:['Whole-run speed / HR','m/min/bpm',true],steadyEfficiency:['Post-warmup speed / HR','m/min/bpm',true],
 earlyEffect:['Early versus late speed / HR','%',true],drift:['Steady-block decoupling','%',false],
 hrr1:['60-second HR recovery','bpm'],hrr2:['120-second HR recovery','bpm'],
 cadence:['Cadence','spm'],contact:['Ground contact time','ms'],stride:['Stride length','m'],oscillation:['Vertical oscillation','cm'],
 ratio:['Vertical ratio','%'],power:['Running power','W'],aerobicTE:['Garmin aerobic Training Effect',''],
 anaerobicTE:['Garmin anaerobic Training Effect',''],load:['Garmin activity training load',''],rpe:['Recorded exertion','/10']
};
export const METRICS=Object.fromEntries(Object.entries(metrics).map(([k,[label,unit,higher]])=>[k,{label,unit,higher}]));
export const BUCKETS=['<1','1–2','3–4','5–7','8–14','15+'];
export function bucketFor(v){return n(v)===null||v<0?null:BUCKETS[v<1?0:v<3?1:v<5?2:v<8?3:v<15?4:5];}

export function buildSpine(input){
 const qc={invalid:0,duplicate:0,suspected:0,missingDetail:0};
 const runs=[],seen=new Set();
 for(const row of [...input].sort((a,b)=>time(a?.startTime)-time(b?.startTime))){
   const t=time(row?.startTime),device=row?.source||'fitbit';
   if(!row?.runId||!Number.isFinite(t)||!valid(row.activeSeconds,1,86400)||!valid(row.distanceMiles,.001,150)){qc.invalid++;continue;}
   const identity=device+':'+(row.sourceActivityId??row.runId);
   if(seen.has(identity)||seen.has('id:'+row.runId)){qc.duplicate++;continue;}
   seen.add(identity);seen.add('id:'+row.runId);
   runs.push({...row,t,device});
 }
 runs.sort((a,b)=>a.t-b.t);
 for(let i=0;i<runs.length;i++){
   const r=runs[i],prev=runs[i-1];
   r.suspectedDuplicate=Boolean(prev&&r.t-prev.t<=120000&&Math.abs(r.distanceMiles-prev.distanceMiles)/r.distanceMiles<.12&&Math.abs(r.activeSeconds-prev.activeSeconds)/r.activeSeconds<.15);
   if(r.suspectedDuplicate)qc.suspected++;
   if(!r.detailFile)qc.missingDetail++;
 }
 // Preserve ambiguous IDs for audit but don't let a probable duplicate create a fake exposure.
 const canonical=runs.filter(r=>!r.suspectedDuplicate);
 canonical.forEach((r,i)=>{
   r.previousId=canonical[i-1]?.runId??null;
   r.previousStart=canonical[i-1]?.t??null;
   r.gapDays=i?(r.t-canonical[i-1].t)/DAY:null;
   r.bucket=bucketFor(r.gapDays);
 });
 return {runs:canonical,qc,excluded:runs.filter(r=>r.suspectedDuplicate)};
}

function normalize(detail,start,end,device){
 const qc={pace:0,hr:0,dynamics:0,overlap:0};
 function sorted(rows,parse,kind){
   const same=new Set(),out=[];
   for(const r of rows||[]){
     const t=time(r.time),p=parse(r,t);
     if(!p||!Number.isFinite(t)||same.has(t)||t<start-1500||t>end+1500){qc[kind]++;continue;}
     same.add(t);out.push(p);
   }
   return out.sort((a,b)=>a.t-b.t);
 }
 const candidatePace=sorted(detail.paceSeries,(p,t)=>{
   const s=p.seconds,d=p.distanceMiles;
   if(!valid(s,.15,65)||!valid(d,0,.35)||d/s*3600>20)return null;
   const midpoint=device==='garmin'?t-s*500:t;
   return {t,start:midpoint-s*500,end:midpoint+s*500,v:d*MI/s};
 },'pace');
 const pace=[];
 for(const p of candidatePace){
   if(pace.length&&p.start<pace.at(-1).end-1){qc.overlap++;continue;}
   pace.push(p);
 }
 const hr=sorted(detail.heartRateSeries,(p,t)=>valid(p.value,45,220)?{t,v:p.value}:null,'hr');
 const dy=sorted(detail.dynamicsSeries,(p,t)=>({t,values:Object.fromEntries(Object.entries(dynamics).map(([k,[key,lo,hi]])=>[k,valid(p[key],lo,hi)?p[key]:null]))}),'dynamics');
 return {pace,hr,dy,qc};
}
const segment=(p,a,b)=>Math.max(0,Math.min(b,p.end)-Math.max(a,p.start))/1000;
function windowOf(stream,a,b){
 const {pace,hr,dy}=stream;
 const covered=(b-a)/1000;
 let dur=0,dist=0,bpm=0;
 let hi=0;
 for(const p of pace){
   if(p.end<=a||p.v<1.5||p.v>5.5)continue;
   if(p.start>=b)break;
   const left=Math.max(p.start,a),right=Math.min(p.end,b);
   while(hi+1<hr.length&&hr[hi+1].t<=left)hi++;
   for(let j=hi;j<hr.length&&hr[j].t<right;j++){
     const h=hr[j];
     const stop=Math.min(hr[j+1]?.t??h.t+1000,h.t+12000);
     const dt=segment({start:Math.max(h.t,left),end:Math.min(stop,right)},a,b);
     if(dt){dur+=dt;dist+=dt*p.v;bpm+=dt*h.v;}
   }
 }
 const coverage=Math.min(covered?dur/covered:0,1),usable=coverage>=.8;
 const out={coverage,seconds:dur,meters:dist,hrSeconds:bpm,avgHr:usable?bpm/dur:null,pace:usable?MI*dur/dist:null,efficiency:usable?60*dist/bpm:null};
 for(const k of Object.keys(dynamics)){
   let weighted=0,seconds=0;
   for(let i=0;i<dy.length;i++){
     const p=dy[i];if(p.t>=b)break;if(p.t+1500<=a||p.values[k]===null)continue;
     const dt=segment({start:p.t,end:Math.min(dy[i+1]?.t??p.t+1000,p.t+1500)},a,b);
     weighted+=p.values[k]*dt;seconds+=dt;
   }
   out[k]=seconds>=covered*.8?weighted/seconds:null;
 }
 return out;
}
const efficiency=(p,h)=>valid(p,180,3600)&&valid(h,45,220)?60*MI/p/h:null;
const sameRun=(a,b)=>a.runId===b.runId;
function traceMetrics(row,detail){
 const start=row.t,end=time(detail.endTime??row.endTime);
 if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start||end-start>6*3600000)return {trace:[],windows:{},telemetryQC:null};
 const stream=normalize(detail,start,end,row.device);
 const getWindow=(a,b)=>end-start>=b*MIN?windowOf(stream,start+a*MIN,start+b*MIN):null;
 const trace=[];
 if(stream.pace.length||stream.hr.length)for(let minute=0;minute<Math.floor((end-start)/MIN);minute++)trace.push({minute,...getWindow(minute,minute+1)});
 const early=getWindow(5,15),late=getWindow(20,30),warmup=getWindow(0,5),post=getWindow(10,30);
 // Fixed 10-minute halves of a common post-warmup window; suppress if pace changes >5%.
 const a=getWindow(10,20),b=late;
 const drift=a?.efficiency&&b?.efficiency&&Math.abs(a.pace/b.pace-1)<=.05?100*(1-b.efficiency/a.efficiency):null;
 return {trace,windows:{warmup,early,late,post},drift,telemetryQC:stream.qc};
}
export function prepRun(row,detail={}){
 const {trace,windows,drift,telemetryQC}=traceMetrics(row,detail);
 const w=detail.weather?.average, g=detail.garminMetrics, native=detail.garminNative;
 const weather={temp:get(w,'tempF'),dew:get(w,'dewpointF')??get(row,'dewpointF'),solar:get(w,'solarRadiationWm2')??get(row,'solarRadiationWm2'),wind:get(w,'windAvgMph')};
 const pace=get(row,'averagePaceSecondsPerMile'),hr=get(row,'averageHeartRate');
 const sameWindows=windows.early?.efficiency&&windows.late?.efficiency;
 const m={
   pace,avgHr:hr,peakHr:get(row,'peakHeartRate'),efficiency:efficiency(pace,hr),
   steadyEfficiency:windows.post?.efficiency??null,earlyEffect:sameWindows?100*(windows.early.efficiency/windows.late.efficiency-1):null,
   drift:drift??null,hrr1:get(row,'hrr1'),hrr2:get(row,'hrr2'),
   cadence:get(g,'avgCadenceSpm'),contact:get(g,'avgGroundContactMs'),stride:get(g,'avgStrideLengthM'),oscillation:get(g,'avgVerticalOscillationCm'),
   ratio:median(trace.map(p=>p.ratio)),power:get(g,'avgPowerWatts'),aerobicTE:get(native,'aerobicTrainingEffect'),
   anaerobicTE:get(native,'anaerobicTrainingEffect'),load:get(native,'activityTrainingLoad'),
   rpe:valid(detail.recordedRpe,0,10)?detail.recordedRpe:null
 };
 const intent=['easy','tempo','intervals','race','recovery'].includes(detail.workoutIntent)?detail.workoutIntent:'unknown';
 return {...row,metrics:m,weather,intent,routeId:detail.routeId??null,sensor:detail.heartRateSensor??null,trace,windows,telemetryQC,
   workoutEnd:detail.endTime??row.endTime,recoverySource:detail.heartRateRecoverySource??detail.heartRateRecovery?.source??null,
   fileAvailable:Boolean(detail.startTime)};
}

export function addBaselines(rows){
 return rows.map(r=>{
   const cutoff=r.previousStart??r.t;
   const prior=rows.filter(x=>x.device===r.device&&x.t<=cutoff&&x.t<r.t&&x.t>=cutoff-42*DAY&&x.gapDays>=1&&x.gapDays<5);
   const vals=prior.map(x=>x.metrics.steadyEfficiency).filter(v=>n(v)!==null);
   const before=rows.filter(x=>x.t<=cutoff&&x.t<r.t&&x.t>cutoff-28*DAY);
   return {...r,baseline:vals.length>=3?median(vals):null,recentMiles:before.length>=3?before.reduce((s,x)=>s+x.distanceMiles,0):null,baselineN:vals.length};
 });
}
export function summarize(rows,key){
 return BUCKETS.map(bucket=>{
   const values=rows.filter(x=>x.bucket===bucket&&n(x.metrics?.[key])!==null).map(r=>r.metrics[key]);
   return {bucket,n:values.length,median:median(values),values};
 });
}
export function returnEpisodes(rows){
 const s=[...rows].sort((a,b)=>a.t-b.t);
 return s.flatMap((r,i)=>{
   if(i<1||!(r.gapDays>=5)||r.previousId!==s[i-1].runId)return [];
   const a=s[i+1],b=s[i+2];
   const one=a&&a.previousId===r.runId&&a.gapDays<5?a:null;
   const two=one&&b&&b.previousId===one.runId&&b.gapDays<5?b:null;
   return [{gapDays:r.gapDays,stages:[s[i-1],r,one,two]}];
 });
}
const comparable=r=>r.gapDays>=1&&r.gapDays<15;
const ratioScales=new Set(['efficiency','steadyEfficiency']);
function midpoint(k,y){return ratioScales.has(k)&&y>0?Math.log(y):y;}
function effectScale(k,v){return ratioScales.has(k)?100*Math.expm1(v):v;}
function blockInterval(rows,estimate){
 const blocks=new Map();
 for(const r of rows){
   const idx=Math.floor(r.t/(28*DAY));
   if(!blocks.has(idx))blocks.set(idx,[]);
   blocks.get(idx).push(r);
 }
 if(blocks.size<8)return null;
 const group=[...blocks.values()],samples=[];
 let seed=1446985;
 for(let i=0;i<500;i++){
   const draw=[];
   for(let j=0;j<group.length;j++){seed=(Math.imul(1664525,seed)+1013904223)>>>0;draw.push(...group[Math.floor(seed/4294967296*group.length)]);}
   const v=estimate(draw);
   if(n(v)!==null)samples.push(v);
 }
 samples.sort((a,b)=>a-b);
 return samples.length>=450?[samples[Math.floor(samples.length*.025)],samples[Math.floor(samples.length*.975)]]:null;
}
export function continuous(rows,key){
 const used=rows.filter(r=>n(r.gapDays)!==null&&comparable(r)&&n(r.metrics?.[key])!==null);
 const byDevice=new Map();
 for(const r of used){if(!byDevice.has(r.device))byDevice.set(r.device,[]);byDevice.get(r.device).push(r);}
 const selected=[...byDevice].filter(([,s])=>s.length>=15&&s.filter(r=>r.gapDays>=5).length>=4).sort((a,b)=>b[1].length-a[1].length)[0];
 if(!selected)return null;
 const [device,data]=selected;
 const est=s=>{
   const xs=s.map(r=>Math.log2(r.gapDays)),ys=s.map(r=>midpoint(key,r.metrics[key]));
   const x=avg(xs),y=avg(ys);
   const den=xs.reduce((a,t)=>a+(t-x)**2,0);
   return den>0?effectScale(key,xs.reduce((a,t,i)=>a+(t-x)*(ys[i]-y),0)/den):null;
 };
 return {n:data.length,device,slope:est(data),interval:blockInterval(data,est),
   scale:ratioScales.has(key)?'%':'native units',method:'Within-device unadjusted association per doubling, 1–<15 days'};
}
export function matchRuns(rows,key,{maxTemp=6,maxDew=6,maxSolar=125,maxWind=3,matchDuration=true}={}){
 const eligible=rows.filter(r=>comparable(r)&&n(r.metrics?.[key])!==null&&r.baseline!==null&&r.recentMiles!==null&&Object.values(r.weather??{}).length===4&&Object.values(r.weather).every(v=>n(v)!==null));
 const controls=eligible.filter(r=>r.gapDays>=1&&r.gapDays<3);
 const exposed=eligible.filter(r=>r.gapDays>=5);
 const pairs=exposed.flatMap(r=>{
   const ds=controls.flatMap(c=>{
     if(sameRun(r,c)||r.device!==c.device||r.intent!==c.intent||r.routeId!==c.routeId||r.sensor!==c.sensor||
       Math.abs(r.t-c.t)>60*DAY||Math.abs(r.baseline/c.baseline-1)>.12||Math.abs(r.recentMiles/c.recentMiles-1)>.4||
       (matchDuration&&Math.abs(r.activeSeconds/c.activeSeconds-1)>.25))return [];
     const d=[(r.weather.temp-c.weather.temp)/maxTemp,(r.weather.dew-c.weather.dew)/maxDew,(r.weather.solar-c.weather.solar)/maxSolar,(r.weather.wind-c.weather.wind)/maxWind];
     if(d.some(v=>Math.abs(v)>1))return [];
     return [{c,distance:d.reduce((s,v)=>s+v*v,0)+Math.abs(r.t-c.t)/DAY/60+Math.abs(r.baseline/c.baseline-1)}];
   }).sort((a,b)=>a.distance-b.distance).slice(0,3).map(x=>x.c);
   return ds.length?[{exposed:r,controls:ds,delta:effectScale(key,midpoint(key,r.metrics[key])-avg(ds.map(c=>midpoint(key,c.metrics[key]))))}]:[];
 });
 const effect=pairs.length>=4?median(pairs.map(p=>p.delta)):null;
 const uniqueControls=new Set(pairs.flatMap(p=>p.controls.map(c=>c.runId))).size;
 // Reused controls couple pair differences; don't imply independent confidence intervals.
 return {pairs,n:pairs.length,effect,interval:null,uniqueControls,eligible:eligible.length,exposed:exposed.length,
   scale:ratioScales.has(key)?'%':'native units',
   method:'Same device; nominally similar realized duration, weather, and pre-gap baseline/load. Unknown intent, route, or sensor can still confound.'};
}
