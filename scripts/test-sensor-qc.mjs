import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
// Import browser ES module without changing the repository's package type.
const source=await readFile(new URL('../docs/v2/js/sensor-qc.js',import.meta.url),'utf8');
const {cadenceQC,runningMechanics}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const fixture=(change={},gap=0)=>{
 const rows=Array.from({length:40},(_,i)=>({time:new Date(1700000000000+(i+(i>=20?gap:0))*1000).toISOString(),cadenceSpm:165,powerWatts:250,groundContactMs:280,strideLengthM:.9,...change[i]}));
 return [rows,rows.map((p,i)=>({time:p.time,paceSecondsPerMile:change[i]?.pace||650}))];
};
let [r,p]=fixture({20:{cadenceSpm:90}});let q=cadenceQC(r,p);assert.equal(q.rows[20].cadenceSpm,165);assert.equal(r[20].cadenceSpm,90);
[r,p]=fixture(Object.fromEntries([20,21,22].map(i=>[i,{cadenceSpm:0,powerWatts:0,groundContactMs:null,strideLengthM:null}])));q=cadenceQC(r,p);assert.equal(q.flags.filter(f=>f.status==='excluded').length,3);assert.equal(q.rows[21].cadenceSpm,null);
[r,p]=fixture({20:{cadenceSpm:0,powerWatts:0,groundContactMs:null,strideLengthM:null,pace:3000}});q=cadenceQC(r,p);assert.equal(q.rows[20].cadenceSpm,0);
[r,p]=fixture({20:{cadenceSpm:92},21:{cadenceSpm:92}},45);q=cadenceQC(r,p);assert.equal(q.rows[20].cadenceSpm,92);assert.ok(q.flags.some(f=>f.status==='resume-preserved'));
[r,p]=fixture(Object.fromEntries(Array.from({length:15},(_,i)=>[i+15,{cadenceSpm:110,pace:1200}])));q=cadenceQC(r,p);assert.equal(q.rows[22].cadenceSpm,110);
assert.equal(cadenceQC([],[]).qcAverage,null);
console.log('Cadence QC regression fixtures passed');

[r,p]=fixture({20:{cadenceSpm:92,groundContactMs:null},21:{cadenceSpm:92,groundContactMs:null}},45);
q=runningMechanics(r,p);assert.equal(q.runningRows[20].cadenceSpm,null);assert.equal(q.runningRows[20].powerWatts,null);assert.equal(q.runningRows[28].cadenceSpm,165);assert.equal(r[20].cadenceSpm,92);
[r,p]=fixture();q=runningMechanics(r,p);assert.equal(q.excludedCount,0);
console.log('Movement transition fixtures passed');
