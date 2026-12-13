// Run with Node 22+. The test uses exactly the same bundled DSP and codecs
// as the downloaded page. No server or external dependencies are needed.
const fs=require('node:fs'), path=require('node:path'),assert=require('node:assert/strict');
const file=name=>fs.readFileSync(path.join(__dirname,'..',name));
const html=file('docs/index.html').toString();
assert(html===file('docs/Part-Minus.html').toString());
const code=Buffer.from(html.match(/WORKER_BINARY='([^']+)'/)[1],'base64').toString('utf8');
const scope={Worker:class{}},messages=[];
const post=m=>{if(m.type!=='progress')messages.push(m)};
const engine=Function('self','globalThis','Worker','module','exports','postMessage',code.replace('await WasmMediaEncoder.','await self.WasmMediaEncoder.')+';return {FFT,align,separatePass,safeLevel}')(
  scope,scope,scope.Worker,undefined,undefined,post);
const dispatch=async data=>{await scope.onmessage({data});const out=messages.pop();assert(out);return out};
function testFFT(){
 const n=4096,x=Float32Array.from({length:n},(_,i)=>Math.sin(23*i)+.3*Math.cos(i*.001)),y=x.slice().reverse();
 const a=x.slice(),b=y.slice(),fft=new engine.FFT(n);
 fft.run(a,b);fft.run(a,b,true);
 assert(a.every((v,i)=>Math.abs(v-x[i])<2e-5));assert(b.every((v,i)=>Math.abs(v-y[i])<2e-5));
}
function testSeparation(){
 const sr=44100,mid=[76,67,50],n=sr*2;
 const voices=mid.map(note=>Float32Array.from({length:n},(_,i)=>.12*Math.sin(2*Math.PI*440*2**((note-69)/12)*i/sr)));
 const input=[Float32Array.from(voices[0],(v,i)=>v+voices[1][i]+voices[2][i])];
 const map={tuning:0,notes:mid.map((n,p)=>({p,n,b:0,e:2}))};
 const projection=(c,i)=>c[0].reduce((s,x,k)=>s+x*voices[i][k],0);
 for(let p=0;p<3;p++){
   let y=input;
   for(let pass=0;pass<5;pass++)y=engine.separatePass(y,sr,0,map,null,p,.94,pass);
   const gains=mid.map((_,k)=>projection(y,k)/projection(input,k));
   assert(gains[p]<.10,gains);assert(gains.every((v,k)=>p===k||v>.88),gains);
 }
 const unity=engine.separatePass(input,sr,0,map,null,0,0,0);
 assert(unity[0].every((v,i)=>Math.abs(v-input[0][i])<.00001));
}
(async()=>{
 testFFT();testSeparation();
 const score=JSON.parse(file('test/andante.json'));
 const audio=new File([file('assets/andante.mp3')],'andante.mp3');
 const match=await dispatch({action:'analyze',file:audio,score});
 assert.equal(match.type,'ready');assert.equal(match.voices,4);assert.equal(match.measures.length,12);
 assert(Math.abs(match.start-1.8)<.3);assert(Math.abs(match.end-24)<.5);assert(match.duration>31);
 const preview=await dispatch({action:'render',part:1,passes:1,strength:90,offset:1.2,preview:true});
 assert.equal(preview.type,'done');assert.equal(preview.file,null);assert(Math.abs(preview.to-preview.from-20)<.001);
 const measures=await dispatch({action:'compare',part:0,strength:94,offset:1.2});
 assert.equal(measures.type,'comparison');assert.equal(measures.report.trials.length,5);
 assert(measures.report.trials.every(v=>v[0]>4&&v[1]<4));
 assert(measures.report.trials[4][0]>measures.report.trials[2][0]);
 for(const passes of [0,6,2.5]){
   const bad=await dispatch({action:'render',part:0,passes,strength:94,preview:false});
   assert.equal(bad.type,'failure');
 }
 const export1=await dispatch({action:'render',part:0,passes:5,strength:94,preview:false});
 assert.equal(export1.type,'done');assert.equal(export1.file.type,'audio/mpeg');assert(export1.file.size>650000);
 const chunk=await dispatch({action:'listen',start:1,length:3,token:3,mode:'mix'});
 assert.equal(chunk.frames,3*44100);assert.equal(chunk.a.length,2);assert.equal(chunk.b.length,2);
 assert(chunk.b[0].every(Number.isFinite));assert(chunk.b[0].some((v,i)=>Math.abs(v-chunk.a[0][i])>.01));
 assert.throws(()=>engine.align([new Float32Array(44100*16)],score),/reliable musical match/);
 console.log('Passed FFT, mono selectivity, unity reconstruction, silence rejection, quartet alignment, preview, five-pass comparison and filtering, stereo playback and MP3 encoding.');
})().catch(e=>{console.error(e);process.exitCode=1});
