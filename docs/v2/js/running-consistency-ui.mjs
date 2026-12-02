import { METRICS, buildSpine, prepRun, addBaselines, summarize, continuous, matchRuns, returnEpisodes } from './running-consistency.mjs';

const section = document.querySelector('#running-consistency');
const by = id => section.querySelector('#rc-' + id);
const finite = Number.isFinite;
const nfmt = (v, digits = 1) => finite(v) ? v.toFixed(digits) : '—';
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const colors = { garmin: '#74d9b7', fitbit: '#a4c6ff', mapmyrun: '#c7a0f4', other: '#afbdce', gap: '#fac58d' };
const deviceColor = device => colors[String(device).toLowerCase()] || colors.other;
const formatDate = ms => new Date(ms).toISOString().slice(0, 10);
const title = row => row.date + ' · ' + row.device;
const detailHref = row => row?.detailFile && row.runId != null ? 'index.html?run=' + encodeURIComponent(row.runId) : null;
const runLink = row => !row ? '—' : detailHref(row) ? '<a href="' + esc(detailHref(row)) + '">' + esc(title(row)) + '</a>' : esc(title(row));
const meta = key => METRICS[key] || {label:key,unit:''};
const metricValue = (row,key) => row?.metrics?.[key];
const note = message => '<p class="af-note">' + esc(message) + '</p>';
function fmt(v, key, delta = false) {
  if (!finite(v)) return '—';
  if (key === 'pace' && !delta && v > 0) {
    const s = Math.round(v);
    return Math.floor(s/60) + ':' + String(s%60).padStart(2,'0') + '/mi';
  }
  const unit = meta(key).unit;
  const digits = ['efficiency','steadyEfficiency'].includes(key) ? 2 : 1;
  return (delta && v > 0 ? '+' : '') + nfmt(v,digits) + (unit ? ' ' + unit : '');
}

const opts = values => values.map(([value, label]) =>
  '<option value="' + esc(value) + '">' + esc(label) + '</option>').join('');
const select = (key,label,options) => '<label>' + esc(label) + '<select id="rc-' + key + '">' + opts(options) + '</select></label>';
const input = (key,label,type,extra = '') => '<label>' + esc(label) + '<input id="rc-' + key + '" type="' + type + '" ' + extra + '></label>';
const table = (headers, rows, empty = 'No comparable observations for this selection.') => rows.length
  ? '<div class="rc-table-wrap" tabindex="0" role="region" aria-label="' + esc(headers.join(', ')) + '"><table class="rc-table"><thead><tr>' + headers.map(x => '<th scope="col">'+esc(x)+'</th>').join('') + '</tr></thead><tbody>' + rows.map(r => '<tr>'+r.map(x => '<td>'+x+'</td>').join('')+'</tr>').join('') + '</tbody></table></div>'
  : note(empty);
const card = (key,heading,wide = false) => '<section class="af-card' + (wide ? ' wide' : '') + '"><h3>' + esc(heading) + '</h3><div id="rc-' + key + '"></div></section>';
const stat = (label,value) => '<div><span>'+esc(label)+'</span><strong>'+esc(value)+'</strong></div>';
function range(values, fallback = [0,1], pad = .08) {
  if (!values.length) return fallback;
  let min = Math.min(...values), max = Math.max(...values);
  const p = (max-min)*pad || Math.abs(min)*.05 || 1;
  return [min-p,max+p];
}
function plot({dots = [], lines = [], xDomain, yDomain, xName, yName, label, xTicks, yTick, regions = []}) {
  if (!dots.length && !lines.some(line => line.points.length)) return note('No measured values with these filters.');
  const W=590,H=245,left=64,right=568,top=18,bottom=196;
  const xd=xDomain ?? range(dots.map(p=>p.x)), yd=yDomain ?? range(dots.map(p=>p.y));
  const scale=(p,d,a,b)=>a+(p-d[0])/(d[1]-d[0]||1)*(b-a);
  const x=t=>scale(t,xd,left,right), y=t=>scale(t,yd,bottom,top);
  const makeTicks=(a,b)=>Array.from({length:5},(_,i)=>a+(b-a)*i/4);
  const xt=xTicks ?? makeTicks(...xd).map(v=>[v,nfmt(v,1)]);
  const yt=makeTicks(...yd);
  const ticks=yt.map(v=>'<line class="rc-axis" x1="'+left+'" x2="'+right+'" y1="'+y(v)+'" y2="'+y(v)+'"/><text class="rc-tick" x="'+(left-6)+'" y="'+(y(v)+4)+'" text-anchor="end">'+esc(yTick?.(v)??nfmt(v,1))+'</text>').join('')
    + xt.map(([v,l])=>'<text class="rc-tick" x="'+x(v)+'" y="'+(bottom+20)+'" text-anchor="middle">'+esc(l)+'</text>').join('');
  const zones=regions.map(([start,end,color])=>'<rect x="'+x(start)+'" y="'+top+'" width="'+(x(end)-x(start))+'" height="'+(bottom-top)+'" fill="'+color+'"/>').join('');
  const segments=lines.map(({points,color})=>{
    let path='', previous=null;
    for (const p of points) {
      const newSegment=previous===null || (p.breakBefore ?? (p.x-previous>2));
      path+=(newSegment?'M':'L')+x(p.x)+' '+y(p.y)+' ';
      previous=p.x;
    }
    return '<path d="'+path+'" fill="none" stroke="'+color+'" stroke-width="2" vector-effect="non-scaling-stroke"/>';
  }).join('');
  const marks=dots.map(p=>{
    const cx=x(p.x),cy=y(p.y);
    const shape='<circle class="rc-dot" cx="'+cx+'" cy="'+cy+'" r="'+(p.r??4)+'" fill="'+p.color+'"/>';
    const tip='<title>'+esc(p.title)+'</title>';
    return p.href ? '<a href="'+esc(p.href)+'" aria-label="'+esc(p.title)+'"><circle class="rc-target" cx="'+cx+'" cy="'+cy+'" r="12"/>'+shape+tip+'</a>' : '<g>'+shape+tip+'</g>';
  }).join('');
  return '<div class="rc-chart"><svg viewBox="0 0 '+W+' '+H+'" role="group" aria-label="'+esc(label)+'">'+zones+ticks+segments+marks+'<text class="rc-tick" x="'+((left+right)/2)+'" y="239" text-anchor="middle">'+esc(xName)+'</text><text class="rc-tick" transform="translate(14 105) rotate(-90)" text-anchor="middle">'+esc(yName)+'</text></svg></div>';
}

const caseDates = ['2026-11-25', '2026-12-02'];
const traceKeys = ['avgHr','pace','cadence','contact','stride','oscillation','ratio','power'];
const dayMs = 86400000;
const state = { rows: [], qc: {}, episodes: [], detailsAvailable: 0, failures: 0 };
function layout() {
  by('results').innerHTML = '<div class="af-card"><h3>Explore the data</h3><div class="rc-controls" id="rc-filters">'
    +select('metric','Outcome',Object.entries(METRICS).map(([k,m])=>[k,m.label]))
    +select('gap-axis','Gap chart axis',[['compressed','Extended gaps compressed'],['linear','Linear days']])
    +select('device','Recording source',[['','All sources'],...Array.from(new Set(state.rows.map(r=>r.device))).sort().map(x=>[x,x])])
    + input('from','Start date','date')+input('to','End date','date')
    +input('min-duration','Minimum minutes','number','min="0" step="1" inputmode="numeric"')
    +input('max-duration','Maximum minutes','number','min="0" step="1" inputmode="numeric"')
    +select('gap','Gap filter',[['','All recorded gaps'],...Array.from(new Set(state.rows.map(r=>r.bucket).filter(x=>x!=null))).map(x=>[x,x])])
    +select('weather','Weather measure',[['temp','Temperature (°F)'],['dew','Dew point (°F)'],['solar','Solar radiation (W/m²)'],['wind','Wind (mph)']])
    +input('min-weather','Weather minimum','number','step="any"')+input('max-weather','Weather maximum','number','step="any"')
    +select('intent','Workout intent',[['','All intents'],...Array.from(new Set(state.rows.map(r=>r.intent||'unknown'))).sort().map(i=>[i,i==='unknown'?'Not documented':i])])
    +'</div><button class="rc-button" id="rc-reset" type="button">Reset filters</button><p class="af-note" id="rc-coverage"></p></div>'
    +'<div class="af-grid rc-grid">'+card('stats','Statistical summary',true)+card('scatter','Consistency scatterplot',true)
    +card('groups','Gap comparison',true)+card('returns','Return-to-running analysis',true)+card('early','Early-run telemetry',true)
    +card('matches','Matched-run comparisons',true)+card('timeline','Longitudinal timeline',true)+'</div>';
  by('metric').value = 'steadyEfficiency';
  if (!by('metric').value) by('metric').value = Object.keys(METRICS)[0];
  by('filters').addEventListener('input',render);
  by('reset').addEventListener('click',()=>{
    by('filters').querySelectorAll('input').forEach(el=>el.value='');
    for (const key of ['device','gap','intent']) by(key).value='';
    by('weather').value='temp';
    by('gap-axis').value='compressed';
    by('metric').value=METRICS.steadyEfficiency?'steadyEfficiency':Object.keys(METRICS)[0];
    render();
  });
  const traceRuns=state.rows.filter(r=>r.trace?.length).slice().reverse();
  const runOpts=[['','Select a workout'],...traceRuns.map(r=>[r.runId,title(r)])];
  by('early').innerHTML='<div class="rc-controls">'+select('trace-a','First workout',runOpts)+select('trace-b','Second workout',runOpts)+select('trace-key','Telemetry',traceKeys.filter(k=>METRICS[k]).map(k=>[k,meta(k).label]))+'</div><div id="rc-trace"></div>';
  by('trace-a').value = traceRuns.find(r=>r.date===caseDates[0])?.runId ?? traceRuns[1]?.runId ?? traceRuns[0]?.runId ?? '';
  by('trace-b').value = traceRuns.find(r=>r.date===caseDates[1])?.runId ?? traceRuns[0]?.runId ?? '';
  for (const key of ['trace-a','trace-b','trace-key']) by(key).addEventListener('change', renderEarly);
  renderEarly();
}
function passes(row) {
  const val = key=>by(key).value;
  const bound = (x,min,max) => (!val(min)||finite(x)&&x>=Number(val(min)))&&(!val(max)||finite(x)&&x<=Number(val(max)));
  return (!val('device')||String(row.device)===val('device')) && (!val('gap')||String(row.bucket)===val('gap'))
    && (!val('from')||row.date>=val('from')) && (!val('to')||row.date<=val('to'))
    && (!val('intent')||(row.intent||'unknown')===val('intent'))
    && bound(finite(row.activeSeconds)?row.activeSeconds/60:null,'min-duration','max-duration')
    && bound(row.weather?.[val('weather')],'min-weather','max-weather');
}
function effectFmt(v,key,scale) {
  if (!finite(v)) return '—';
  if (scale==='%') return (v>0?'+':'')+v.toFixed(1)+'%';
  if (meta(key).unit==='%') return (v>0?'+':'')+v.toFixed(1)+' pp';
  return fmt(v,key,true);
}
function summaryInterval(ci, key, scale) {
  return Array.isArray(ci) && ci.length===2 && ci.every(finite) ? effectFmt(ci[0],key,scale)+' to '+effectFmt(ci[1],key,scale) : 'Not estimable';
}
function render() {
  const key=by('metric').value, m=meta(key), rows=state.rows.filter(passes), chosen=new Set(rows.map(r=>r.runId));
  const points=rows.filter(r=>finite(r.gapDays)&&finite(metricValue(r,key)));
  const gaps=rows.filter(r=>finite(r.gapDays));
  const grouped=summarize(rows,key)||[];
  const result=continuous(rows,key);
  const matches=matchRuns(rows,key)||{pairs:[]};
  by('coverage').textContent = rows.length+' of '+state.rows.length+' indexed workouts shown · '+points.length+' with gap and outcome · '+state.detailsAvailable+' workout traces loaded'+(state.failures?' · '+state.failures+' detail files unavailable':'')+'. Gaps were calculated before filtering. Index audit: '+(state.qc.invalid??0)+' invalid rows, '+(state.qc.duplicate??0)+' duplicate IDs, '+(state.qc.suspected??0)+' probable duplicates excluded.';
  by('stats').innerHTML = '<div class="rc-summary">'
    +stat('Outcomes with measured gaps',String(points.length))
    +stat('Continuous change per doubling'+(result?.n?' ('+result.device+', n='+result.n+')':''),effectFmt(result?.slope,key,result?.scale))
    +stat('Continuous 95% interval',summaryInterval(result?.interval,key,result?.scale))
    +stat('Matched difference (n='+(matches.n??0)+')',effectFmt(matches.effect,key,matches.scale))
    +stat('Matched 95% interval',summaryInterval(matches.interval,key,matches.scale))
    +stat('Strength of evidence',matches.interval&&matches.n>0?'Exploratory association':'Insufficient controlled evidence')
    +'</div>'+note((result?.method||'Continuous fit unavailable at this coverage')+'. '+(matches.exposed??0)+' eligible long-gap runs; '+(matches.uniqueControls??0)+' distinct matched short-gap controls. The continuous estimate is descriptive, not a causal adjustment or a threshold test. An unavailable interval or match is not proof of no effect.');
  const yName = m.unit || m.label;
  const tickY = v=>key==='pace'&&v>0 ? fmt(v,key).replace('/mi','') : nfmt(v, m.unit?.startsWith('m/')?2:1);
  const compressed = by('gap-axis').value==='compressed';
  const transform=days=>compressed?Math.log2(1+days):days;
  const maxGap=Math.max(3,...points.map(r=>r.gapDays));
  const xTicks=compressed ? [0,1,3,7,14,30,120,480].filter(d=>d<=maxGap*1.05).map(d=>[transform(d),d]) : undefined;
  by('scatter').innerHTML = plot({xName:'Days since previous indexed run'+(compressed?' (compressed scale)':''),yName,label:m.label+' by observed gap',
    xDomain:[0,transform(maxGap)*1.04],xTicks,yTick:tickY,
    dots:points.map(r=>({x:transform(r.gapDays),y:metricValue(r,key),title:title(r)+' · '+nfmt(r.gapDays,2)+' days · '+fmt(metricValue(r,key),key),href:detailHref(r),color:deviceColor(r.device)}))})
    +'<p class="rc-legend"><span><i class="rc-swatch" style="background:'+colors.garmin+'"></i>Garmin</span><span><i class="rc-swatch" style="background:'+colors.fitbit+'"></i>Fitbit</span><span>Tap or focus a linked point to open the workout.</span></p>'
    +'<details><summary>View points as a table</summary>'+table(['Workout','Gap','Outcome'],points.map(r=>[runLink(r),nfmt(r.gapDays,2)+' d',esc(fmt(metricValue(r,key),key))]))+'</details>';
  const gpoints=grouped.flatMap((g,i)=>{
    const values=Array.isArray(g.values)?g.values.filter(finite):[];
    return [
      ...values.map((v,j)=>({x:i+((j*17)%23-11)*.021,y:v,color:colors.fitbit,title:g.bucket+' · '+fmt(v,key),r:3})),
      ...(finite(g.median)?[{x:i,y:g.median,color:colors.gap,title:g.bucket+' median · '+fmt(g.median,key),r:6}]:[])
    ];
  });
  by('groups').innerHTML = plot({dots:gpoints,xDomain:[-.5,Math.max(0,grouped.length-1)+.5],xTicks:grouped.map((g,i)=>[i,g.bucket]),xName:'Gap band (days)',yName,yTick:tickY,label:'Outcome distribution by gap band'})
    +table(['Gap band','Measured runs','Median'],grouped.map(g=>[esc(g.bucket),esc(g.n),esc(fmt(g.median,key))]))
    +note('Gold marks the group median. These distributions are unadjusted.');
  renderReturns(state.episodes.filter(e=>chosen.has(e.stages[1]?.runId)),key);
  by('matches').innerHTML = table(['Long-gap run','Short-gap comparator(s)','Difference'], (matches.pairs||[]).map(p=>[
    runLink(p.exposed), (p.controls||[]).map(runLink).join(' '),esc(effectFmt(p.delta,key,matches.scale))
  ]),'No controls passed the matching rules for this selection.')
    +note('The difference is long-gap minus its matched comparator average. '+(matches.method||'Matches describe observed similarities, not causal effects.'));
  const dateOf=r=>Date.parse(r.date+'T00:00:00Z');
  const plottable=rows.filter(r=>finite(dateOf(r))&&finite(metricValue(r,key)));
  const dates=range(rows.map(dateOf).filter(finite),[0,dayMs],.015);
  const timeTicks=Array.from({length:3},(_,i)=>{const t=dates[0]+(dates[1]-dates[0])*i/2;return [t,formatDate(t)];});
  const plotTimeline=(data,value,timelineLabel,axis,tick)=>plot({
    xName:'Workout date',yName:axis,label:timelineLabel,xDomain:dates,xTicks:timeTicks,yTick:tick,
    dots:data.filter(r=>finite(dateOf(r))).map(r=>({
      x:dateOf(r),y:value(r),color:r.gapDays>=5?colors.gap:deviceColor(r.device),
      href:detailHref(r),title:title(r)+' · '+(finite(r.gapDays)?nfmt(r.gapDays,2)+'-day observed gap':'gap unknown')
       +(finite(metricValue(r,key))?' · '+fmt(metricValue(r,key),key):'')
    }))
  });
  by('timeline').innerHTML = plotTimeline(plottable,r=>metricValue(r,key),m.label+' over time with gap markers',yName,tickY)
    +note('Gold marks the first indexed run after an observed 5+ day gap. A missing activity can look like a break; points are not proof of uninterrupted inactivity.')
    +'<details><summary>Show observed gap days over time</summary>'+plotTimeline(gaps,r=>r.gapDays,'Observed running gaps over time','Gap days')+'</details>';

}
function renderReturns(episodes,key) {
  const labels=['Final pre-gap','First back','Second back','Third back'];
  const points=labels.map((label,i)=>{
    const deltas=episodes.filter(e=>e.stages[0]?.device===e.stages[i]?.device).map(e=>[metricValue(e.stages[0],key),metricValue(e.stages[i],key)]).filter(x=>x.every(finite)).map(([a,b])=>b-a).sort((a,b)=>a-b);
    const mid=Math.floor(deltas.length/2), value=!deltas.length?null:deltas.length%2?deltas[mid]:(deltas[mid-1]+deltas[mid])/2;
    const baselineDeltas=key==='steadyEfficiency' ? episodes
      .map(e=>[e.stages[1]?.baseline,metricValue(e.stages[i],key),e.stages[1]?.device,e.stages[i]?.device])
      .filter(([a,b,d1,d2])=>finite(a)&&a>0&&finite(b)&&d1===d2).map(([a,b])=>100*(b/a-1)).sort((a,b)=>a-b) : [];
    const bmid=Math.floor(baselineDeltas.length/2);
    const baseline=baselineDeltas.length ? baselineDeltas.length%2 ? baselineDeltas[bmid] : (baselineDeltas[bmid-1]+baselineDeltas[bmid])/2 : null;
    return {label,value,n:deltas.length,baselineN:baselineDeltas.length,baseline,x:i,y:value,color:colors.gap,title:label+' · median '+fmt(value,key,true)+' · n='+deltas.length};
  });
  by('returns').innerHTML=plot({dots:points.filter(p=>finite(p.y)),xDomain:[-.3,3.3],xTicks:labels.map((l,i)=>[i,l]),
    xName:'Observed position in the episode',yName:'Change vs. final pre-gap',label:'Paired return-stage changes'})
    +table(['Stage','Pairs','Median change vs. final pre-gap',...(key==='steadyEfficiency'?['Past-only baseline pairs','Median relative to baseline']:[])],points.map(p=>[esc(p.label),p.n,esc(fmt(p.value,key,true)),...(key==='steadyEfficiency'?[p.baselineN,esc(effectFmt(p.baseline,key,'%'))]:[])]))
    +'<details><summary>Individual interruption episodes ('+episodes.length+')</summary>'
    +table(['Gap',...labels],episodes.map(e=>[nfmt(e.gapDays,2)+' d',...e.stages.map(r=>r ? runLink(r)+' · '+esc(fmt(metricValue(r,key),key)) : '—')]))+'</details>'
    +note('These are paired descriptive comparisons, not adjusted recovery estimates. The pre-gap run may not represent baseline. The past-only reference uses earlier runs recorded on the same device; it does not establish statistical recovery. A missing later stage is not imputed.');
}
function renderEarly() {
  const key=by('trace-key').value||'avgHr',m=meta(key),selected=['trace-a','trace-b'].map((id,i)=>({row:state.rows.find(r=>r.runId===by(id).value),color:i?colors.gap:colors.fitbit})).filter(x=>x.row);
  const lines=selected.map(({row,color})=>({color,points:(row.trace||[]).filter(s=>finite(s.minute)&&s.minute>=0&&finite(s[key])).map(s=>({x:s.minute,y:s[key]}))}));
  const windowKeys=[['warmup','0–5'],['early','5–15'],['late','20–30'],['post','10–30']];
  const windowTable=table(['Workout','Window (min)','Usable HR + pace','Pace','Mean HR','Selected telemetry'],
    selected.flatMap(({row})=>windowKeys.flatMap(([id,label])=>{
      const w=row.windows?.[id];
      return !w?[]:[[runLink(row),label,finite(w.coverage)?Math.round(w.coverage*100)+'%':'—',esc(fmt(w.pace,'pace')),esc(fmt(w.avgHr,'avgHr')),esc(fmt(w[key],key))]];
    })));
  const limit=Math.max(31,...lines.flatMap(l=>l.points.map(p=>p.x)));
  by('trace').innerHTML = plot({lines,xName:'Elapsed minutes',yName:m.unit||m.label,label:m.label+' by elapsed minute',
    xDomain:[0,limit], yDomain:range(lines.flatMap(l=>l.points.map(p=>p.y))), regions:[[0,5,'#7499cb30'],[5,15,'#7499cb1a'],[20,30,'#70d9b51a']],
    xTicks:[0,5,10,15,20,30,...(limit>35?[limit]:[])].map(v=>[v,String(Math.round(v))]), yTick:key==='pace'?v=>fmt(v,'pace').replace('/mi',''):undefined})
    +selected.map(({row,color})=>'<p class="rc-legend"><span><i class="rc-swatch" style="background:'+color+'"></i>'+runLink(row)+'</span><span>'+nfmt(row.weather?.temp,1)+' °F · '+nfmt(row.weather?.dew,1)+' °F dew point · '+nfmt(row.weather?.solar,0)+' W/m² sun · '+nfmt(row.weather?.wind,1)+' mph wind</span></p>').join('')
    +windowTable+note('Shading: minutes 0–5 (startup), 5–15 (early), and 20–30 (later). Traces are descriptive; absent samples stay blank. These two workout selectors are independent of the cohort filters.')
    +'<details><summary>Minute values as a table</summary>'+table(['Workout','Elapsed minute',m.label], selected.flatMap(({row})=>(row.trace||[]).filter(s=>finite(s.minute)&&finite(s[key])).map(s=>[runLink(row),esc(nfmt(s.minute,1)),esc(fmt(s[key],key))])))+'</details>';
}
async function json(path) {
  const response = await fetch(path,{cache:'no-store'});
  if (!response.ok) throw new Error('HTTP '+response.status);
  return response.json();
}
let busy=false;
async function start() {
  if (busy || !by('results').hidden) return;
  busy=true; by('load').disabled=true;
  try {
    by('status').textContent='Reading the current running index…';
    const index=await json('../data/run-index.json');
    const {runs,qc}=buildSpine(index.runs||[]);
    state.qc=qc;
    const processed=new Array(runs.length);
    state.detailsAvailable=0;state.failures=0;
    let next=0,done=0;
    await Promise.all(Array.from({length:Math.min(4,runs.length)},()=> (async ()=>{
      while (next<runs.length) {
        const pos=next++, row=runs[pos];
        let detail=null;
        if (typeof row.detailFile==='string'&&/^data\/runs\/[\w./-]+\.json$/.test(row.detailFile)&&!row.detailFile.includes('..')) {
          try { detail=await json('../'+row.detailFile); state.detailsAvailable++; }
          catch { state.failures++; }
        }
        processed[pos]=prepRun(row,detail??{});
        if (++done%6===0||done===runs.length) by('status').textContent='Preparing workout '+done+' of '+runs.length+'…';
      }
    })()));
    state.rows=addBaselines(processed);
    state.episodes=returnEpisodes(state.rows);
    layout();
    render();
    by('results').hidden=false;
    by('load').hidden=true;
    by('status').textContent='Analysis ready. Uses the current sanitized workout feed.';
  } catch(error) {
    by('status').textContent='Could not load the experiment. Try again. ('+error.message+')';
    console.error(error);
  } finally { busy=false;by('load').disabled=false; }
}
if (section) {
  by('load').addEventListener('click',start);
  window.addEventListener('hashchange',()=>{if(location.hash==='#running-consistency')start();});
  if (location.hash==='#running-consistency') start();
}
