// Stereo, score-constrained harmonic filtering. A real left channel and a
// real right channel share one complex FFT. Applying the same real gain to
// each conjugate pair preserves the local interchannel phase and balance.
class Spectrum {
  constructor(n,sr){
    this.n=n; this.sr=sr; this.bin=sr/n;this.h=n>>1;
    this.fft=new FFT(n);this.re=new Float32Array(n);this.im=this.re.slice();
    this.power=new Float32Array(this.h+1);this.x=this.power.slice();this.y=this.x.slice();this.z=this.x.slice();
  }
  read(ch,mid){
    const l=ch[0],r=ch[1]||l,{fft,n,h,re,im,power,x,y,z}=this;
    const a=mid-h;
    for(let i=0;i<n;i++){
      const j=i+a,w=fft.win[i];
      if(j>=0&&j<l.length){re[i]=l[j]*w;im[i]=r[j]*w}
      else re[i]=im[i]=0;
    }
    fft.run(re,im);
    let peak=1e-12;
    for(let k=1;k<h;k++){
      const u=re[k]+re[n-k],v=im[k]-im[n-k],s=im[k]+im[n-k],t=re[n-k]-re[k];
      const L=u*u+v*v,R=s*s+t*t,S=L+R+1e-16;
      power[k]=S;if(S>peak)peak=S;
      x[k]=(L-R)/S; y[k]=2*(u*s+v*t)/S; z[k]=2*(v*s-u*t)/S;
    }
    this.peak=peak;
  }
}
function activeReader(notes,tuning){
  // The same per-note calibration from the unfiltered source anchors the
  // stereo model, all five filtering passes and the comparison measurements.
  const events=notes.map(n=>({...n,f:hz(n.n+tuning+(n.detune??0))})).sort((a,b)=>a.b-b.b);
  let j=0,live=[];
  return time=>{
    while(j<events.length&&events[j].b<=time+.165)live.push(events[j++]);
    live=live.filter(n=>n.e>time-.32);
    return live;
  };
}
// Learn the stereo image of each part only at spectral peaks consistent
// with a single instrument. Neighbouring bins provide shrinkage. Stereo is
// used as additional evidence, never as an assumption about seating order.
function stereoModel(ch,sr,start,map,numParts,report=()=>{}){
  if(ch.length<2)return null;
  const S=new Spectrum(4096,sr), active=activeReader(map.notes,map.tuning);
  const bins=280; // 25 Hz per bin, up to 7 kHz
  const models=Array.from({length:numParts},()=>new Float64Array(bins*4));
  const stride=Math.round(sr*Math.max(.052,ch[0].length/sr/13000));
  for(let at=0;at<ch[0].length;at+=stride){
    if((at/stride)%120===0)report(at/ch[0].length);
    const t=start+at/sr,live=active(t).filter(a=>t>a.b-.035&&t<a.e+.06);
    if(!live.length)continue;
    S.read(ch,at);
    for(let k=6;k<S.h-1&&k*S.bin<6970;k++){
      const amp=S.power[k];if(amp<S.peak*.004||amp<S.power[k-1]||amp<S.power[k+1])continue;
      const f=k*S.bin;
      let p=-1;
      for(const a of live){
        const h=Math.round(f/a.f);
        if(!h||h>20||Math.abs(f-h*a.f)>Math.max(S.bin*1.18,.025*f))continue;
        if(p!==-1&&p!==a.p){p=-2;break}
        p=a.p;
      }
      if(p<0)continue;
      const idx=Math.floor(f/25),w=Math.sqrt(amp/S.peak),m=models[p];
      for(let a=-3;a<=3;a++){
        const j=(idx+a)*4;
        if(j<0||j>=m.length)continue;
        const wt=w*gauss(a/1.25);
        m[j]+=wt*S.x[k];m[j+1]+=wt*S.y[k];m[j+2]+=wt*S.z[k];m[j+3]+=wt;
      }
    }
  }
  for(const m of models)for(let j=0;j<m.length;j+=4){
    const norm=1/(m[j+3]+2.8);
    m[j]*=norm;m[j+1]*=norm;m[j+2]*=norm;
  }
  return models;
}
// Estimate a player's current intonation from an ensemble of harmonics,
// allowing for vibrato around the note's calibrated center.
function trackTone(S,note){
  const f0=note.f/S.bin;
  let best=-1,center=f0;
  for(let s=-6;s<=6;s++){
    const p=f0*(1+.005*s);
    let val=0;
    for(let h=1;h<=9 && p*h<S.h-2;h++){
      const x=h*p,k=x|0;
      val+=Math.sqrt(Math.sqrt(mix(S.power[k],S.power[k+1],x-k)/S.peak))/(1+.17*h);
    }
    val*=1-.0021*s*s;
    if(val>best){best=val;center=p}
  }
  return {center,energy:best};
}
const bell=Float32Array.from({length:1025},(_,i)=>Math.exp(-.5*(i/320)**2));
function separatePass(ch,sr,origin,map,model,part,depth,pass,report=()=>{}){
  const targetMedian=quantile(map.notes.filter(n=>n.p===part).map(n=>n.n),.50);
  const bassLimit=hz(quantile(map.notes.filter(n=>n.p===part).map(n=>n.n+map.tuning+(n.detune??0)),.015)-4);
  if(!Number.isInteger(pass)||pass<0||pass>4)throw Error('Choose one to five passes.');
  // Pass four resolves close notes on a longer frame. Pass five revisits
  // attacks and releases with a shorter frame and a stricter overlap veto.
  const n=pass===3?8192:pass===4?4096:
    (targetMedian<55? (pass===1?4096:8192):(pass===1?8192:4096));
  const S=new Spectrum(n,sr),{h,bin,re,im,fft}=S;
  const hop=n===4096?512:1024;
  const length=ch[0].length,out=ch.map(()=>new Float32Array(length)),active=activeReader(map.notes,map.tuning);
  const target=new Float32Array(h),keep=target.slice(),mask=target.slice(),prevMask=target.slice(),guard=new Uint8Array(h);
  const side=model?.[part];
  const gain=depth*[1,.79,.62,.53,.48][pass];
  const widen=[1,1.16,1.30,1.14,1.37][pass];
  const maxBin=Math.min(h-2,Math.floor(15500/bin));
  // Frames with no target are unmodified. Normalized Hann overlap-add is
  // equivalent to unity gain even at the first and last output samples.
  for(let at=-h+hop;at<length+h;at+=hop){
    if((at/hop)%128===0)report(clamp(at/length,0,1));
    const t=origin+at/sr,live=active(t);
    const left=at-h;
    if(!live.some(a=>a.p===part)){
      prevMask.fill(0);
      for(let i=Math.max(0,-left);i<Math.min(n,length-left);i++){
        const w=fft.win[i]*fft.win[i]/3,j=i+left;
        out[0][j]+=ch[0][j]*w;if(out[1])out[1][j]+=ch[1][j]*w;
      }
      continue;
    }
    S.read(ch,at);
    target.fill(0);keep.fill(0);mask.fill(0);
    let strong=0,others=0;
    for(const a of live){
      const hit=a.p===part;
      const wLead=(hit?.060:.047)+.12*n/sr,wTail=(hit?.107:.079)+.12*n/sr;
      const env=t<a.b?gauss((a.b-t)/wLead):t>a.e?gauss((t-a.e)/wTail):1;
      if(env<.018)continue;
      const {center,energy}=trackTone(S,a);
      const weight=env*(.27+.73*clamp(energy/2.2,0,1.25));
      if(hit)strong=Math.max(strong,env);
      else others=Math.max(others,env);
      const maxH=Math.min(66,Math.floor(maxBin/center));
      for(let j=1;j<=maxH;j++){
        const f=j*center;
        const sigma=Math.sqrt(1.05+.000137*f*f)*(hit?widen:1);
        const lo=Math.max(1,Math.ceil(f-3.16*sigma)),hi=Math.min(maxBin,Math.floor(f+3.16*sigma));
        const a0=weight/(1+.31*(j-1)), inv=320/sigma;
        for(let k=lo;k<=hi;k++){
          const p=a0*bell[Math.floor(Math.abs(k-f)*inv)];
          if(hit){if(p>target[k])target[k]=p}
          else if(p>keep[k]){keep[k]=p;guard[k]=a.p}
        }
      }
    }
    const protect=[1,1.8,2.8,3.6,4.5][pass];
    for(let k=2;k<maxBin;k++){
      let x=target[k],y=keep[k];
      if(x<.0005)continue;
      const f=k*bin;
      // Bias the soft mask using both level difference and complex phase.
      // Fall back to a shared harmonic mask for mono or diffuse recordings.
      if(side&&f<6950&&y>.001){
        const ix=Math.floor(f/25)*4,m=model[guard[k]];
        const dx=side[ix]-m[ix],dy=side[ix+1]-m[ix+1],dz=side[ix+2]-m[ix+2];
        const dot=dx*(S.x[k]-.5*(side[ix]+m[ix]))+dy*(S.y[k]-.5*(side[ix+1]+m[ix+1]))+dz*(S.z[k]-.5*(side[ix+2]+m[ix+2]));
        x*=Math.exp(clamp(dot*2.2,-2.4,2.4));
      }
      const noise=.006+f*0.0000005;
      let prob=x/(x+protect*y+noise);
      if(pass>0)prob*=prob;
      if(pass>=3){
        // Further reduction is reserved for regions with weak competition.
        // Guard the immediate neighbours of a surviving player's peak too.
        const spill=Math.max(keep[k-1],keep[k+1]||0,y);
        prob*=x/(x+2.5*spill+noise);
        if(pass===4)prob*=Math.sqrt(prob);
      }
      mask[k]=prob*strong*gain;
    }
    // On the optional third pass, also lower residual bow noise in
    // exposed runs. Reserve a guard interval on both sides of any other
    // player's note and leave the low-frequency room noise intact.
    if(pass===2 && others<.65 && strong>.20){
      const solo=.84*depth*strong*(1-others/.65)**2;
      for(let k=Math.floor(bassLimit/bin);k<maxBin;k++){
        const tilt=clamp((k*bin-bassLimit)/85,0,1);
        mask[k]+=solo*tilt*(1-mask[k]);
      }
    }
    for(let k=1;k<h;k++){
      const m=.12*(mask[k-1]+(mask[k+1]||0))+.76*mask[k];
      const g=1-(prevMask[k]=.81*m+.19*prevMask[k]);
      re[k]*=g;im[k]*=g;re[n-k]*=g;im[n-k]*=g;
    }
    fft.run(re,im,true);
    for(let i=Math.max(0,-left);i<Math.min(n,length-left);i++){
      const w=fft.win[i]/3,j=i+left;
      out[0][j]+=re[i]*w;if(out[1])out[1][j]+=im[i]*w;
    }
  }
  return out;
}
function safeLevel(processed){
  let peak=0;
  for(const c of processed)for(let i=0;i<c.length;i++)peak=Math.max(peak,Math.abs(c[i]));
  if(!Number.isFinite(peak))throw Error('The audio could not be filtered safely.');
  return Math.min(1,.984/Math.max(.00001,peak));
}
if(typeof module!=='undefined'&&module.exports)module.exports.separate={separatePass,stereoModel,safeLevel};
