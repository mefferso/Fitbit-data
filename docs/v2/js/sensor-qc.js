// QC v2: conservative cadence-only correction, immutable source.
export const QC_VERSION='cadence-v2';
const valid=v=>typeof v==='number'&&Number.isFinite(v);
const median=a=>{const s=[...a].sort((a,b)=>a-b),m=Math.floor(s.length/2);return s.length?(s[m]+s[Math.floor((s.length-1)/2)])/2:null;};
export function cadenceQC(dynamics=[],pace=[]){
 const rows=dynamics.map(p=>({...p})), times=rows.map(p=>Date.parse(p.time));
 const speeds=new Map(pace.filter(p=>valid(p.paceSecondsPerMile)&&p.paceSecondsPerMile>0).map(p=>[Date.parse(p.time),3600/p.paceSecondsPerMile]));
 const candidates=rows.map((p,i)=>{
  if(!valid(p.cadenceSpm)||!Number.isFinite(times[i]))return false;
  const neighbors=[];
  for(let j=Math.max(0,i-30);j<Math.min(rows.length,i+31);j++)if(j!==i&&Math.abs(times[j]-times[i])<=7500&&valid(rows[j].cadenceSpm))neighbors.push(rows[j].cadenceSpm);
  if(neighbors.length<8)return false;
  const m=median(neighbors),mad=median(neighbors.map(v=>Math.abs(v-m)));
  return m>=140&&Math.abs(p.cadenceSpm-m)>Math.max(15,3.5*1.4826*mad);
 });
 const flags=[];
 // A recording gap is not a cadence error; identify resume samples without inventing data.
 for(let i=1;i<rows.length;i++)if(times[i]-times[i-1]>6000){
  for(let k=i;k<rows.length&&times[k]-times[i]<5000;k++)if(valid(rows[k].cadenceSpm)&&rows[k].cadenceSpm<140){
   flags.push({time:rows[k].time,raw:rows[k].cadenceSpm,value:rows[k].cadenceSpm,status:'resume-preserved',reason:'low cadence after recording gap; possible genuine restart'});
   candidates[k]=false;
  }
 }
 for(let i=0;i<rows.length;){
  if(!candidates[i]){i++;continue;}
  let j=i;while(candidates[j+1]&&times[j+1]-times[j]<=1500)j++;
  const before=dynamics[i-1],after=dynamics[j+1],a=before?.cadenceSpm,b=after?.cadenceSpm;
  const t0=times[i-1],t1=times[j+1];
  const ref=speeds.get(t0),end=speeds.get(t1);
  const continuous=valid(ref)&&valid(end)&&ref>=4&&Math.abs(end-ref)<=ref*.2&&Array.from({length:j-i+1},(_,k)=>speeds.get(times[i+k])).every(v=>valid(v)&&Math.abs(v-ref)<=ref*.2);
  const corroborated=rows.slice(i,j+1).every(p=>valid(p.groundContactMs)&&p.groundContactMs>0&&valid(p.powerWatts)&&p.powerWatts>0);
  const short=valid(a)&&valid(b)&&a>=140&&b>=140&&Math.abs(a-b)<=10&&t1-t0<=6000&&times[i]-t0<=1500&&t1-times[j]<=1500;
  const dropout=short&&continuous&&rows.slice(i,j+1).every(p=>p.cadenceSpm===0&&p.powerWatts===0&&!valid(p.groundContactMs)&&!valid(p.strideLengthM));
  const corrected=short&&continuous&&corroborated;
  for(let k=i;k<=j;k++){
   const raw=rows[k].cadenceSpm;
   const value=corrected?Math.round((a+(b-a)*(times[k]-t0)/(t1-t0))*10)/10:dropout?null:raw;
   rows[k].cadenceSpm=value;
   flags.push({time:rows[k].time,raw,value,status:corrected?'interpolated':dropout?'excluded':'suspect-preserved',reason:corrected?'short local outlier; steady speed and running dynamics present':dropout?'zero cadence and power despite continuing GPS movement; ambiguous dropout or brief coast': 'local outlier; insufficient evidence to distinguish movement transition'});
  }
  i=j+1;
 }
 const average=a=>{const v=a.map(p=>p.cadenceSpm).filter(valid);return v.length?v.reduce((s,x)=>s+x,0)/v.length:null;};
 return {version:QC_VERSION,rows,flags,rawAverage:average(dynamics),qcAverage:average(rows),validSamples:rows.filter(p=>valid(p.cadenceSpm)).length};
}

export const MECHANICS_KEYS=['cadenceSpm','groundContactMs','verticalOscillationCm','powerWatts','strideLengthM','verticalRatioPct','groundContactBalancePct'];
// Display selection only: never change official totals or infer missing measurements.
export function runningMechanics(dynamics=[],pace=[]){
 const qc=cadenceQC(dynamics,pace),times=dynamics.map(p=>Date.parse(p.time));
 const speed=new Map(pace.filter(p=>valid(p.paceSecondsPerMile)&&p.paceSecondsPerMile>0).map(p=>[Date.parse(p.time),3600/p.paceSecondsPerMile]));
 const reasons=new Map();
 const mark=(i,reason)=>{if(i>=0&&i<times.length&&!reasons.has(i))reasons.set(i,reason);};
 for(let i=1;i<times.length;i++)if(times[i]-times[i-1]>6000){
   for(let k=i-1;k>=0&&times[i-1]-times[k]<3e3;k--)mark(k,'pre-gap transition');
   // Resume window ends after 3 consecutive running-like samples, max 12 seconds.
   let stable=0;
   for(let k=i;k<times.length&&times[k]-times[i]<12000;k++){
     const p=dynamics[k];
     if(valid(p.cadenceSpm)&&p.cadenceSpm>=140&&valid(p.groundContactMs)&&p.groundContactMs>0)stable++;else stable=0;
     if(stable>=3)break;
     mark(k,'post-gap transition');
   }
 }
 for(let i=0;i<times.length;i++){
   const p=dynamics[i],v=speed.get(times[i]);
   if(valid(p.cadenceSpm)&&p.cadenceSpm<140&&!valid(p.groundContactMs)&&((valid(v)&&v<4.5)||p.cadenceSpm===0)){
     mark(i,'walking or uncertain movement');
     // Include adjacent braking/acceleration only when contiguous.
     for(let k=i-3;k<=i+3;k++)if(Math.abs(times[k]-times[i])<=3000)mark(k,'walking transition');
   }
 }
 const flagsByTime=new Map(qc.flags.map(f=>[f.time,f]));
 const rows=qc.rows.map((p,i)=>{
   const reason=reasons.get(i)||(flagsByTime.get(p.time)?.status==='excluded'?'uncertain sensor dropout':null);
   if(!reason)return p;
   const out={...p};for(const key of MECHANICS_KEYS)out[key]=null;return out;
 });
 return {...qc,runningRows:rows,excludedCount:reasons.size,transitions:[...reasons].map(([i,reason])=>({time:dynamics[i].time,reason,raw:dynamics[i]}))};
}
