// Deterministic quartet recordings with independently specified pitch.
// Generate at the mono analysis rate, without consulting the app's pitch code.
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const score=require('./andante.json'),sr=11025;
const html=fs.readFileSync(path.join(__dirname,'../docs/Part-Minus.html'),'utf8');
const worker=Buffer.from(html.match(/WORKER_BINARY='([^']+)'/)[1],'base64').toString('utf8');
const {align,activeReader,separatePass,pitchCalibration}=Function('module',worker.slice(worker.indexOf('// All analysis times'),worker.indexOf('// Stream through the MP3'))+';return {align,activeReader,separatePass,pitchCalibration}')(undefined);
const sounding=score.variants[0].notes;
const beat=.55,start=.8,stop=start+score.variants[0].q*beat;
function synth(reference,players=[0,0,0,0],drift=0,sr=11025,only=-1){
 const samples=new Float32Array(Math.ceil(sr*(stop+1.3)));
 for(const ev of sounding){
   if(only>=0&&ev.p!==only)continue;
   const t=start+ev.b*beat,until=start+ev.e*beat;
   const first=Math.round(t*sr),last=Math.round(until*sr)-125;
   let phase=ev.p*.4;
   for(let i=first;i<last;i++){
     const age=(i-first)/sr,env=Math.min(1,age*45,(last-i)/410);
     const bend=players[ev.p]+drift*((i/sr-start)/(stop-start)-.5)+2*Math.sin(2*Math.PI*5.6*age);
     const hz=reference*2**((ev.n-69+bend/100)/12);
     phase+=2*Math.PI*hz/sr;
     samples[i]+=.1*env*(Math.sin(phase)+.32*Math.sin(phase*2)+.23*Math.sin(phase*3)+.09*Math.sin(phase*5));
   }
 }
 return samples;
}
function check(mono,expected){
 const result=align(null,score,()=>{},()=>{},mono);
 const pitch=result.pitch;
 console.log('A',expected,'estimate',pitch.hz.toFixed(2),'players',pitch.individual.map(x=>x?.toFixed(2)),'range',pitch.low.toFixed(2),pitch.high.toFixed(2),'matched',result.start.toFixed(2),result.end.toFixed(2));
 assert(Math.abs(result.start-start)<.42 && Math.abs(result.end-stop)<1.2);
 assert.equal(result.measures.length,12);
 assert(pitch.confident);
 assert(pitch.trace.length>1&&pitch.trace.every(Number.isFinite));
 assert(Math.abs(pitch.hz-expected)<.45,'concert pitch');
 assert(result.notes.every(n=>Number.isFinite(n.detune)));
 return result;
}
for(const a of [415,428,432,440,442,446,466]){
 const out=check(synth(a),a);
 const first=activeReader(out.notes,out.tuning)(start+.06);
 assert.equal(first.length,4);
 for(const note of first)assert(Math.abs(1200*Math.log2(note.f/(a*2**((note.n-69)/12))))<5);
}
const offsets=[9,-8,4,-3];
const varying=check(synth(439,offsets,26),439);
for(let i=0;i<offsets.length;i++){
 const got=1200*Math.log2(varying.pitch.individual[i]/439);
 assert(Math.abs(got-offsets[i])<4,'player '+i);
}
const noteError=(n,offset)=>Math.abs(offset-offsets[n.p]-26*(((n.b+n.e)/2-start)/(stop-start)-.5));
const err=fn=>varying.notes.reduce((a,n)=>a+noteError(n,fn(n)),0)/varying.notes.length;
const measured=1200*Math.log2(varying.pitch.hz/439);
const constant=err(()=>measured),tracking=err(n=>measured+n.detune*100);
console.log('Average note-center error in cents, fixed ensemble vs tracked',constant.toFixed(2),tracking.toFixed(2));
assert(tracking<constant*.55);
const music=synth(432),extra=synth(446).reverse();
const mixed=new Float32Array(music.length+extra.length*2);
mixed.set(music);mixed.set(extra,music.length);mixed.set(extra,music.length+extra.length);
check(mixed,432);
// A415 is close to a whole semitone below A440. Test the resulting filter
// against a known first-violin stem and the exact remaining instruments.
const full=synth(415,undefined,0,44100);
const violin=synth(415,undefined,0,44100,0);
const matched=align([full],score);
const fixed={notes:matched.notes.map(n=>({...n,detune:0})),tuning:0};
function errorEnergy(map){
 let practice=full;
 return [0,1,2,3,4].map(pass=>{
   [practice]=separatePass([practice],44100,0,map,null,0,.94,pass);
   let error=0;
   for(let i=0;i<full.length;i++)error+=(practice[i]-(full[i]-violin[i]))**2;
   return error;
 });
}
const baseline=errorEnergy(fixed),tracked=errorEnergy(matched);
const db=baseline.map((v,i)=>10*Math.log10(v/tracked[i]));
console.log('A415 quartet, error reduction vs forced A440 in dB for passes 1–5',db.map(x=>x.toFixed(2)));
assert(db.every(x=>x>0),'Each pass must improve on the forced 440 Hz reference');
// Ambiguous unisons contribute zero isolated peaks. Keep the initial grid.
const unison={start:0,end:4,notes:[0,1,2].map(p=>({p,n:69,b:0,e:4}))};
const empty={T:100,tuning:.1,grid:new Float32Array(100).fill(.1),energy:new Float32Array(100).fill(1),gate:.001,
    peaks:Float32Array.from({length:200},(_,i)=>i%2?1:69.1),maxP:1};
const uncertain=pitchCalibration(unison,empty,3,true);
assert.equal(uncertain.pitch.confident,false);
assert(uncertain.pitch.individual.every(x=>x===null));
assert(Math.abs(uncertain.tuning-.1)<.0001);
console.log('Passed automatic pitch, intonation drift and differently tuned unmatched audio.');
