'use strict';
// All analysis times are on the original decoded audio clock. The score supplies
// candidate frequencies and time windows only. No oscillator feeds the output.
const RATE=44100, FPS=25, STRIDE=3, LOW=34, HIGH=101, DIM=HIGH-LOW+1;
const clamp=(v,lo,hi)=>v<lo?lo:v>hi?hi:v;
const fract=v=>v-Math.floor(v);
// 440 defines the MIDI coordinate system. Every measured offset is in
// semitones relative to that convention. The recording is never resampled
// to change its pitch, nor is the displayed, rounded estimate fed back in.
const midi=f=>69+12*Math.log2(f/440);
const hz=n=>440*Math.pow(2,(n-69)/12);
const concertA=offset=>hz(69+offset);
const mix=(a,b,x)=>a+(b-a)*x;
const gauss=x=>Math.exp(-.5*x*x);
const quantile=(ar,f)=>ar.length?ar.slice().sort((a,b)=>a-b)[Math.min(ar.length-1,Math.floor(ar.length*f))]:0;
function lerp(a,x){
  x=clamp(x,0,a.length-1);const i=x|0;
  return i+1===a.length?a[i]:mix(a[i],a[i+1],x-i);
}
class FFT {
  constructor(n){
    this.n=n;
    this.rev=new Int32Array(n);
    this.cos=new Float32Array(n/2);
    this.sin=new Float32Array(n/2);
    this.win=new Float32Array(n);
    for(let i=0;i<n;i++){
      const a=2*Math.PI*i/n;
      this.rev[i]=(this.rev[i>>1]>>>1)|((i&1)*(n>>1));
      this.win[i]=.5-.5*Math.cos(a);
      if(i<n/2){this.cos[i]=Math.cos(a);this.sin[i]=-Math.sin(a)}
    }
  }
  run(r,x,inverse=false){
    const {n,rev,cos,sin}=this;
    for(let i=0;i<n;i++){
      const j=rev[i];if(j<=i)continue;
      let v=r[i];r[i]=r[j];r[j]=v;v=x[i];x[i]=x[j];x[j]=v;
    }
    for(let h=1;h<n;h*=2){
      const stride=n/(h*2);
      for(let base=0;base<n;base+=2*h){
        for(let i=base,j=0;i<base+h;i++,j+=stride){
          const k=i+h,c=cos[j],s=inverse?-sin[j]:sin[j];
          const a=r[k]*c-x[k]*s,b=r[k]*s+x[k]*c;
          r[k]=r[i]-a;x[k]=x[i]-b;r[i]+=a;x[i]+=b;
        }
      }
    }
    if(inverse)for(let i=0;i<n;i++){r[i]/=n;x[i]/=n}
  }
}
// Pitched peaks at 40 ms intervals. Estimate concert pitch before folding
// harmonics onto their possible fundamentals. Keep octave information.
function features(ch,progress=()=>{},mono=null){
  const n=2048,dec=4,fs=RATE/dec,hop=fs/FPS,N=mono?mono.length:Math.ceil(ch[0].length/dec),T=Math.ceil(N/hop);
  const a=mono||new Float32Array(N),l=ch?.[0],r=ch?.[1]||l;
  if(!mono)for(let j=0,i=0;j<N-1;j++,i+=dec)a[j]=(l[i]+r[i]+l[i+1]+r[i+1]+l[i+2]+r[i+2]+l[i+3]+r[i+3])*.125;
  const fft=new FFT(n), re=new Float32Array(n),im=new Float32Array(n),spec=new Float32Array(n/2);
  const maxP=42, peaks=new Float32Array(T*maxP*2),energy=new Float32Array(T);
  const xy=new Float64Array(T*3);
  for(let t=0;t<T;t++){
    if(t%700===0)progress(.02+.37*t/T,'Measuring the recording’s tuning');
    const start=t*hop-n/2;let e=0;
    for(let i=0;i<n;i++){
      const j=i+start;const x=j>=0&&j<N?a[j]:0;
      re[i]=x*fft.win[i];e+=re[i]*re[i];
    }
    energy[t]=Math.sqrt(e/n);im.fill(0);fft.run(re,im);
    let max=0;
    for(let i=8;i<850;i++){const w=re[i]*re[i]+im[i]*im[i];spec[i]=w;if(w>max)max=w}
    const threshold=Math.max(1e-8,max*.0006);
    let p=0;
    for(let i=10;i<849&&p<maxP;i++){
      if(spec[i]<threshold||spec[i]<spec[i-1]||spec[i]<=spec[i+1])continue;
      const x=Math.log(1e-13+spec[i-1]), y=Math.log(spec[i]), z=Math.log(1e-13+spec[i+1]);
      const d=.5*(x-z)/(x+z-2*y);
      const m=midi((i+d)*fs/n),w=Math.pow(spec[i]/max,.265);
      peaks[(t*maxP+p)*2]=m;peaks[(t*maxP+p)*2+1]=w;p++;
      if(m>44 && m<88 && w>.42){
        xy[t*3]+=w*w*Math.cos(2*Math.PI*m);
        xy[t*3+1]+=w*w*Math.sin(2*Math.PI*m);
        xy[t*3+2]+=w*w;
      }
    }
  }
  const gate=Math.max(quantile(energy,.85)*.014,1e-6);
  // Circular averaging around each frame estimates the pitch grid modulo
  // a semitone. Exclude silence and limit the influence of dense chords.
  let u=0,v=0;
  for(let t=0;t<T;t++){
    const i=t*3,k=energy[t]<gate?0:1/Math.max(1,xy[i+2]);
    u+=xy[i]*=k;v+=xy[i+1]*=k;xy[i+2]*=k;
  }
  const tuning=Math.atan2(v,u)/(2*Math.PI),grid=new Float32Array(T);
  const window=6*FPS;
  let x=0,y=0,w=0;
  for(let j=0;j<T+window;j++){
    if(j<T){x+=xy[j*3];y+=xy[j*3+1];w+=xy[j*3+2]}
    const k=j-2*window-1;
    if(k>=0){x-=xy[k*3];y-=xy[k*3+1];w-=xy[k*3+2]}
    if(j<window)continue;
    const d=Math.atan2(y,x)/(2*Math.PI)-tuning;
    const trust=clamp((Math.hypot(x,y)/(w+1)-.08)/.23,0,1)*clamp(w/40,0,1);
    grid[j-window]=tuning+trust*(d-Math.round(d));
  }
  progress(.40,'Calibrating the pitch grid');
  const feat={data:new Float32Array(T*DIM),energy,T,tuning,gate,grid,maxP,peaks};
  project(feat,0,T);
  return feat;
}
function project(feat,begin,end){
  const {data,energy,grid,gate,peaks,maxP}=feat;
  data.fill(0,begin*DIM,end*DIM);
  const offs=Array.from({length:7},(_,i)=>12*Math.log2(i+1)),weights=[1,.64,.51,.36,.29,.21,.18];
  for(let t=begin;t<end;t++){
    if(energy[t]<gate)continue;
    const base=t*DIM;
    for(let p=0;p<maxP;p++){
      const i=(t*maxP+p)*2, m=peaks[i]-grid[t],w=peaks[i+1];
      if(!w)break;
      for(let h=0;h<offs.length;h++){
        const pitch=m-offs[h]-LOW;
        if(pitch<-.75)break;
        if(pitch>DIM)continue;
        const f=Math.round(pitch),frac=pitch-f, dev=m<48?.36:.30;
        const s=weights[h]*w;
        if(f>=0&&f<DIM)data[base+f]+=gauss(frac/dev)*s;
        const side=f+(frac>0?1:-1);
        if(side>=0&&side<DIM&&Math.abs(frac)>.2)data[base+side]+=gauss((1-Math.abs(frac))/dev)*s;
      }
    }
    let norm=.000001;
    for(let i=base;i<base+DIM;i++){data[i]=Math.pow(data[i],1.32);norm+=data[i]*data[i]}
    const g=1/Math.sqrt(norm);
    for(let i=base;i<base+DIM;i++)data[i]*=g;
  }
}
function rowsFor(notes,length,idx){
  // A score frame is a sparse, unit length vector of sounding pitches.
  const slots=Array.from({length:Math.ceil(length)},()=>new Map());
  for(const n of notes){
    const start=idx(n.b),end=idx(n.e),p=Math.round(n.n)-LOW;
    if(p<0||p>=DIM)continue;
    for(let j=Math.max(0,Math.floor(start));j<Math.min(end,slots.length);j++){
      const w=Math.min(end,j+1)-Math.max(start,j);
      if(w>0)slots[j].set(p,Math.max(slots[j].get(p)||0,Math.sqrt(w)));
    }
  }
  return slots.map(slot=>{
    const pn=Array.from(slot.keys()),wn=Array.from(slot.values()),len=Math.sqrt(wn.reduce((a,b)=>a+b*b,0))||1;
    return {pn,ww:wn.map(w=>w/len)};
  });
}
function subsample(feat,step){
  const T=Math.ceil(feat.T/step), data=new Float32Array(T*DIM);
  for(let j=0;j<T;j++){
    const begin=j*step,end=Math.min(begin+step,feat.T);
    for(let t=begin;t<end;t++)for(let p=0;p<DIM;p++)data[j*DIM+p]+=feat.data[t*DIM+p]/(end-begin);
  }
  return {T,data};
}
function affinity(row,data,j){
  const {pn,ww}=row;
  let sum=0;
  const b=j*DIM;
  for(let k=0;k<pn.length;k++)sum+=ww[k]*data[b+pn[k]];
  return sum;
}
// Subsequence DTW with free starts and ends on *both* axes. Negative local
// rewards let an unrelated movement fall outside the path. Permitted steps
// cover roughly 32..250 quarter notes per minute, independently of XML tempo.
function coarse(variant,coarseAudio,step,progress){
  const {T,data}=coarseAudio, S=step/STRIDE, scale=4/S;
  const rows=rowsFor(variant.notes,variant.q*scale,q=>q*scale),M=rows.length;
  const dirs=new Uint8Array(M*T);
  let before=new Float32Array(T+5),prev=new Float32Array(T+5),cur=new Float32Array(T+5);
  let last=new Float32Array(T+5),now=new Float32Array(T+5);
  let best=0,ei=0,ej=0;
  const baseline=.418;
  for(let i=0;i<M;i++){
    if(i%160===0)progress(i/M);
    const row=rows[i], rest=!row.pn.length,base=i*T;
    for(let j=5;j<T+5;j++){
      const s=now[j]=rest?-.045:affinity(row,data,j-5)-baseline;
      let v=prev[j-1]+s,d=1;
      const t2=prev[j-2]+.80*(s+now[j-1])-.015;
      if(t2>v){v=t2;d=2}
      const t3=prev[j-3]+.70*(s+now[j-1]+now[j-2])-.058;
      if(t3>v){v=t3;d=3}
      const t4=prev[j-4]+.62*(s+now[j-1]+now[j-2]+now[j-3])-.10;
      if(t4>v){v=t4;d=4}
      const td=before[j-1]+.80*(s+last[j])-.046;
      if(td>v){v=td;d=5}
      if(v<=0){cur[j]=0;continue}
      cur[j]=v; dirs[base+j-5]=d;
      if(v>best){best=v;ei=i;ej=j-5}
    }
    const t=before;before=prev;prev=cur;cur=t;
    const z=last;last=now;now=z;
  }
  let i=ei,j=ej;
  const path=[],aff=[],deltas=[];
  while(i>=0&&j>=0){
    const d=dirs[i*T+j]; if(!d)break;
    const di=d===5?2:1,dj=d===5?1:d;
    for(let k=0;k<di&&k<=i;k++){
      const row=rows[i-k];
      path.push([(i-k+.5)/scale,(j+1-dj*.5+(di===2?(.25-k*.50):0))*step-.5]);
      if(row.pn.length){
        const pos=clamp(Math.round(j-(dj-1)*.5),0,T-1);
        const score=affinity(row,data,pos);
        aff.push(score);
        let ref=0;
        for(const sh of [-33,-17,13,29])ref+=affinity(row,data,((pos+sh)%T+T)%T);
        deltas.push(score-ref*.25);
      }
    }
    i-=di;j-=dj;
  }
  path.reverse();
  const mean=a=>a.reduce((s,x)=>s+x,0)/(a.length||1);
  const contrast=mean(deltas), match=mean(aff), duration=(ej-j)*step/FPS;
  let blocks=0,good=0;
  for(let b=0;b<aff.length;b+=28){
    const block=aff.slice(b,b+28);
    if(block.length<8)continue;
    blocks++;
    if(mean(block)>.49&&mean(deltas.slice(b,b+28))>.145)good++;
  }
  const fraction=good/(blocks||1);
  const eligible=duration>=Math.min(7,featSec(coarseAudio,step)*.67) && path.length>=12 &&
    match>.505 && contrast>.177 && fraction>.52 &&
    (path.length/M>.52 || (ej-j)/T>.50 || (duration>20&&match>.557&&contrast>.24));
  return {variant,path,match,contrast,duration,fraction,eligible,best,scale};
}
const featSec=(coarseAudio,step)=>coarseAudio.T*step/FPS;
function smooth(arr,radius){
  const out=new Float64Array(arr.length);
  for(let i=0;i<arr.length;i++){
    let v=0,w=0;
    for(let k=-radius;k<=radius;k++){
      const wt=radius+1-Math.abs(k),j=i+k,last=arr.length-1;
      let val=arr[clamp(j,0,last)];
      if(j<0)val=2*arr[0]-arr[Math.min(last,-j)];
      if(j>last)val=2*arr[last]-arr[Math.max(0,2*last-j)];
      v+=wt*val;w+=wt;
    }
    out[i]=v/w;
  }
  return out;
}
function extendedLerp(a,t,window){
  const l=a.length-1,k=Math.min(l,window);
  if(t<=0)return a[0]+t*(a[k]-a[0])/k;
  if(t>=l)return a[l]+(t-l)*(a[l]-a[l-k])/k;
  return lerp(a,t);
}
// A second, narrow alignment at 25 Hz refines local note timing while the
// broad path anchors tempo. This is separate from the audio separation passes.
function refine(result,f){
  const {variant,path,scale}=result;
  const coarseLine=smooth(path.map(x=>x[1]),4),q0=path[0][0];
  const guess=q=>extendedLerp(coarseLine,(q-q0)*scale,12);
  let qStart=Math.max(0,q0-.5/scale),qEnd=Math.min(variant.q,path.at(-1)[0]+.5/scale);
  if(qStart<2.0 || guess(0)>-6 && guess(qStart)-guess(0)<22)qStart=0;
  if(variant.q-qEnd<2.05)qEnd=variant.q;
  const A=Math.round(guess(qStart)),B=Math.round(guess(qEnd)),M=B-A;
  if(M<8)throw Error('The shared passage is too short to align.');
  const rows=rowsFor(variant.notes,M,q=>guess(q)-A);
  const band=24,W=band*2+1,dirs=new Uint8Array(M*W),bad=-1e5;
  let prev=new Float32Array(W).fill(bad),prev2=prev.slice(),cur=prev.slice();
  for(let i=0;i<M;i++){
    const row=rows[i];
    for(let d=0;d<W;d++){
      const off=d-band,t=A+i+off;
      if(t<0||t>=f.T){cur[d]=bad;continue}
      const s=(row.pn.length?affinity(row,f.data,t)-.36:(f.energy[t]<f.gate?.07:-.06))-.00048*off*off;
      let v=prev[d]+s,dir=1;
      if(i>1&&d+1<W){
        const p=prev2[d+1]+s+(rows[i-1].pn.length?affinity(rows[i-1],f.data,t)-.36:0)-.072;
        if(p>v){v=p;dir=2}
      }
      if(d>0&&t>0){
        const p=prev[d-1]+s-.072;
        if(p>v){v=p;dir=3}
      }
      if(i<4&&s-.15*i>v){v=s-.15*i;dir=0}
      cur[d]=v;dirs[i*W+d]=dir;
    }
    let tmp=prev2;prev2=prev;prev=cur;cur=tmp;
  }
  let d=0;
  for(let k=1;k<W;k++)if(prev[k]>prev[d])d=k;
  const refined=new Float64Array(M);
  for(let i=M-1;i>=0;){
    const dir=dirs[i*W+d],val=A+i+d-band;
    refined[i]=val;
    if(dir===2){refined[i-1]=val-.5;i-=2;d++}
    else {if(dir===3)d--;i--}
  }
  const line=smooth(refined,2),when=q=>extendedLerp(line,guess(q)-A-.5,14)/FPS;
  const notes=variant.notes.filter(n=>n.e>qStart&&n.b<qEnd).map(n=>({p:n.p,n:n.n,b:when(n.b),e:when(n.e)}));
  let firstNode=notes.reduce((t,n)=>Math.min(t,n.b),Infinity),lastNode=notes.reduce((t,n)=>Math.max(t,n.e),0);
  let start=Math.max(0,Math.max(when(qStart),firstNode)-.22);
  const release=Math.min(when(qEnd),lastNode);
  let end=Math.min(f.T/FPS,release+.68);
  // Prefer a quiet boundary if the next movement starts immediately.
  const endFrame=Math.round(release*FPS);
  let quiet=0;
  for(let i=Math.max(0,endFrame);i<Math.min(f.T,endFrame+41);i++){
    if(f.energy[i]<1.22*f.gate)quiet++;else quiet=0;
    if(quiet===4){end=Math.min(f.T/FPS,i/FPS+.06);break}
  }
  const measures=variant.measures.filter(m=>m.q>=qStart-.01&&m.q<qEnd).map(m=>({num:m.num,time:when(m.q)}));
  return {start,end,qStart,qEnd,notes,measures,when};
}
// A pitch grid alone cannot distinguish (for example) A415 from A440.
// Compare the written notes against a neighbouring grid when the central
// grid does not yield a strong match. Preserve the same acceptance tests.
function shiftedAudio(c,offset){
  if(!offset)return c;
  const data=new Float32Array(c.data.length);
  const a=Math.max(0,offset),b=Math.max(0,-offset);
  for(let i=0;i<data.length;i+=DIM){
    data.set(c.data.subarray(i+a,i+DIM-b),i+b);
  }
  return {data,T:c.T};
}
// One-cent histograms, relative to the coarse grid. Each frame gets at
// most one vote per player even if it has a large number of strong partials.
const HIST=201;
function centerOfPitch(hist,prior,minWeight){
  let sum=0;
  for(let i=0;i<HIST;i++)sum+=hist[i];
  if(sum<1)return {pitch:prior,weight:0,trust:0};
  let middle=0,remain=sum*.5;
  while(middle<HIST-1 && remain>hist[middle])remain-=hist[middle++];
  // Start at the weighted median. Downweight deviations beyond typical
  // vibrato so a few spurious peaks cannot pull the curve toward a neighbour.
  let x=0,w=0;
  for(let i=0;i<HIST;i++)if(hist[i]){
    const v=hist[i]/(1+((i-middle)/24)**4);
    x+=v*i;w+=v;
  }
  const trust=clamp(w/minWeight,0,1)*clamp((w/sum-.28)/.39,0,1);
  return {pitch:mix(prior,(x/w-100)*.01,trust),weight:w,trust};
}
function addHistogram(out,hist,mult=1){
  for(let i=0;i<HIST;i++)out[i]+=mult*hist[i];
}
function pitchCalibration(map,f,count,annotate){
  const base=f.tuning,begin=Math.max(0,Math.floor(map.start*FPS)),end=Math.min(f.T,Math.ceil(map.end*FPS));
  const first=Math.floor(begin/FPS),seconds=Math.max(1,Math.ceil(end/FPS)-first);
  const bins=Array.from({length:count},()=>Array.from({length:seconds},()=>new Float32Array(HIST)));
  const parts=Array.from({length:count},()=>new Float64Array(HIST)),all=new Float64Array(HIST);
  const events=map.notes.map(n=>({n,weight:0,offset:0,square:0,frames:0})).sort((a,b)=>a.n.b-b.n.b);
  const offsets=Array.from({length:10},(_,i)=>12*Math.log2(i+1));
  let cursor=0,live=[];
  const weights=new Float64Array(count);
  for(let t=begin;t<end;t++){
    if(f.energy[t]<f.gate)continue;
    const time=t/FPS;
    while(cursor<events.length&&events[cursor].n.b<time+.038)live.push(events[cursor++]);
    live=live.filter(e=>e.n.e>time-.055);
    if(!live.length)continue;
    const grid=f.grid[t],sec=Math.floor(time)-first;
    weights.fill(0);
    for(const note of live){note.sw=note.sx=note.ss=0;note.f=hz(note.n.n+grid)}
    for(let k=t*f.maxP*2;k<(t+1)*f.maxP*2;k+=2){
      const w=f.peaks[k+1];
      if(!w)break;
      if(w<.30)continue;
      const m=f.peaks[k],freq=hz(m);
      let owner=null,offset=0,harm=0;
      // Only count a peak if exactly one currently sounding score note
      // could have produced it. Use the true harmonic ratios (e.g. 3:1).
      for(const e of live){
        const h=Math.round(freq/e.f);
        if(h<1||h>offsets.length)continue;
        const diff=m-e.n.n-offsets[h-1];
        if(Math.abs(diff-grid)>.61)continue;
        if(owner){owner=null;break}
        owner=e;offset=diff;harm=h;
      }
      if(!owner||Math.abs(offset-grid)>.445||Math.abs(offset-base)>.96)continue;
      const n=owner.n;
      if(time<n.b+.025||time>n.e-.018)continue;
      const a=w*w*clamp(freq/175,.26,1)/(1+.34*(harm-1));
      const d=offset-base;
      owner.sw+=a;owner.sx+=a*d;owner.ss+=a*d*d;
      weights[n.p]+=a;
    }
    for(const e of live)if(e.sw>0){
      const p=e.n.p,d=e.sx/e.sw,wt=e.sw/Math.max(1,weights[p]);
      const pos=d*100+100,i=Math.floor(pos);
      bins[p][sec][i]+=wt*(i+1-pos);
      bins[p][sec][i+1]+=wt*(pos-i);
      e.weight+=wt;e.offset+=wt*d;e.square+=wt*e.ss/e.sw;e.frames++;
    }
  }
  for(let p=0;p<count;p++){
    for(const row of bins[p])addHistogram(parts[p],row);
    addHistogram(all,parts[p]);
  }
  const fallback=quantile(Array.from(f.grid.subarray(begin,end)),.5)-base;
  const center=centerOfPitch(all,fallback,35);
  const individual=parts.map(h=>centerOfPitch(h,center.pitch,28));
  // Sample a slow tuning curve once per second. In passages with rests or
  // unisons the small-sample estimate falls back to the rest of the ensemble.
  const curve=new Float64Array(seconds),curves=parts.map(()=>new Float64Array(seconds));
  const shared=new Float64Array(HIST),local=parts.map(()=>new Float64Array(HIST));
  for(let s=0;s<seconds;s++){
    shared.fill(0);
    for(let p=0;p<count;p++){
      const h=local[p];h.fill(0);
      for(let j=Math.max(0,s-7);j<=Math.min(seconds-1,s+7);j++)addHistogram(h,bins[p][j],1-Math.abs(j-s)/8);
      addHistogram(shared,h);
    }
    curve[s]=centerOfPitch(shared,center.pitch,38).pitch;
    for(let p=0;p<count;p++){
      const prior=curve[s]+clamp(individual[p].pitch-center.pitch,-.13,.13);
      curves[p][s]=centerOfPitch(local[p],prior,30).pitch;
    }
  }
  if(!annotate){
    // Refine the alignment once, on the matched range only, with this
    // recording's score-anchored ensemble tuning. Keep the raw peaks intact.
    for(let t=begin;t<end;t++)f.grid[t]=base+lerp(curve,t/FPS-first-.5);
    project(f,begin,end);
    return;
  }
  let fitted=0;
  for(const e of events){
    const n=e.n,mid=(n.b+n.e)*.5;
    const local=lerp(curves[n.p],mid-first-.5);
    let pitch=local;
    if(e.frames>=3&&e.weight>.65){
      const measured=e.offset/e.weight,spread=Math.sqrt(Math.max(0,e.square/e.weight-measured*measured));
      const trust=.88*clamp(e.weight/3.5,0,1)*clamp((.23-spread)/.12,0,1);
      pitch+=trust*clamp(measured-local,-.26,.26);
      if(trust>.25)fitted++;
    }
    n.detune=pitch-center.pitch;
  }
  const tuning=base+center.pitch;
  const N=Math.min(400,seconds);
  const trace=Array.from({length:N},(_,i)=>concertA(base+lerp(curve,i*(seconds-1)/Math.max(1,N-1))));
  const info={hz:concertA(tuning),cents:tuning*100,confident:center.trust>.68,trace,
    individual:individual.map(r=>r.trust>.68?concertA(base+r.pitch):null),
    low:concertA(base+quantile(Array.from(curve),.1)),high:concertA(base+quantile(Array.from(curve),.9)),
    fitted,notes:events.length};
  return {tuning,pitch:info};
}
function align(ch,score,progress=()=>{},debug=()=>{},mono=null){
  const feat=features(ch,progress,mono);
  if(feat.T<FPS*4)throw Error('Please choose at least four seconds of music.');
  const largest=Math.max(...score.variants.map(v=>v.q));
  const step=STRIDE*Math.max(1,Math.ceil(Math.sqrt(largest*4*feat.T/STRIDE/66000000)));
  const c=subsample(feat,step);
  let best;
  const candidates=[0,-1,1];
  for(let k=0;k<candidates.length;k++){
    const shift=candidates[k],pitched=shiftedAudio(c,shift);
    for(let v=0;v<score.variants.length;v++){
      const report=x=>progress(.46+(.41/candidates.length)*(k+(v+x)/score.variants.length),
        k?'Checking alternate tuning against the score':'Matching notes and repeats');
      const result=coarse(score.variants[v],pitched,step,report);
      debug({tuning:feat.tuning+shift,...result,variant:result.variant.q,path:[result.path[0],result.path.at(-1)]});
      if(result.eligible&&(!best||result.best>best.best*1.001))best={...result,shift};
    }
    if(best&&best.fraction>.68&&best.match>.54&&
       (best.path.length>=best.variant.q*best.scale*.85||best.duration>=feat.T/FPS*.84))break;
  }
  if(!best)throw Error('No reliable musical match. Check the work, movement and key. A short or noisy excerpt can also be hard to align. No audio was changed.');
  progress(.88,'Refining the timing of each note');
  if(best.shift){
    feat.tuning+=best.shift;
    for(let t=0;t<feat.T;t++)feat.grid[t]+=best.shift;
    project(feat,0,feat.T);
  }
  const first=refine(best,feat);
  progress(.91,'Checking tuning in the matched passage');
  pitchCalibration(first,feat,score.names.length,false);
  const map=refine(best,feat);
  progress(.96,'Following each player’s intonation');
  const calibration=pitchCalibration(map,feat,score.names.length,true);
  return {...map,end:Math.min(map.end,mono?mono.length/11025:ch[0].length/RATE),...calibration,agreement:best.fraction,repeats:best.variant.repeats};
}
if(typeof module!=='undefined'&&module.exports)module.exports={align,FFT,features};
