// Measurements use the same bins for all candidates. These estimates describe
// spectral regions, never the loudness of an independently recorded stem.
function probeFrames(audio,rate,start,map,part){
  const S=new Spectrum(4096,rate),active=activeReader(map.notes,map.tuning);
  const stride=Math.floor(rate*.055),limit=Math.floor(5000/S.bin);
  const region=new Uint8Array(limit+1),frames=[];
  for(let at=S.h;at+S.h<audio[0].length;at+=stride){
    const t=start+at/rate, live=active(t).filter(a=>a.b<=t+.018&&a.e>t-.025);
    if(!live.length)continue;
    S.read(audio,at);
    region.fill(0);
    for(const v of live){
      for(let h=1;h<=10;h++){
        const c=h*v.f/S.bin;
        if(c>limit+12)break;
        const w=Math.max(1.6,.031*c);
        for(let i=Math.max(2,Math.ceil(c-w));i<=Math.min(limit,c+w);i++)
          region[i]|=v.p===part?1:2;
      }
    }
    const idx=[],classes=[];
    for(let i=3;i<limit;i++){
      if(!region[i]||S.power[i]<S.peak*.035||S.power[i]<S.power[i-1]||S.power[i]<=S.power[i+1])continue;
      if(region[i]===1||region[i]===2){
        if((region[i-1]|region[i+1])& (3-region[i]))continue;
      }
      idx.push(i);classes.push(region[i]-1);
    }
    if(idx.length)frames.push({at,idx,classes});
  }
  return frames;
}
function probeEnergy(audio,rate,frames){
  const S=new Spectrum(4096,rate),sums=[0,0,0];
  for(const {at,idx,classes} of frames){
    S.read(audio,at);
    for(let k=0;k<idx.length;k++){
      const j=idx[k];
      sums[classes[k]]+=S.power[j-1]+S.power[j]+S.power[j+1];
    }
  }
  return sums;
}
function comparePasses({part,strength,offset}){
  if(!source||!Number.isInteger(part)||part<0||part>=count||strength<10||strength>100||!Number.isFinite(strength)||!Number.isFinite(offset))
    throw Error('Choose a player and a passage first.');
  const from=clamp(Math.round(offset*sr),0,Math.max(0,source[0].length-sr*20));
  const to=Math.min(source[0].length,from+sr*20);
  const lo=Math.max(0,from-Math.round(sr*.35)),hi=Math.min(source[0].length,to+Math.round(sr*.35));
  let out=source.map(c=>c.subarray(lo,hi));
  const excerpt=()=>out.map(c=>c.subarray(from-lo,to-lo));
  const frames=probeFrames(excerpt(),sr,origin+from/sr,mapping,part);
  const counts=[0,0,0];
  for(const f of frames)for(const k of f.classes)counts[k]++;
  const baseline=probeEnergy(excerpt(),sr,frames),trials=[];
  if(counts[0]<12||counts[1]<12||baseline[0]<1e-7||baseline[1]<1e-7)
    throw Error('Too few distinct notes to compare. Try a section where several players have different pitches.');
  if(!spatial)spatial=stereoModel(source,sr,origin,mapping,count,f=>update(.13*f,'Measuring stereo positions'));
  for(let pass=0;pass<5;pass++){
    out=separatePass(out,sr,origin+lo/sr,mapping,spatial,part,strength/100,pass,
       f=>update(.13+.87*(pass+f)/5,'Testing pass '+(pass+1)+' of 5'));
    const e=probeEnergy(excerpt(),sr,frames);
    trials.push(e.map((a,i)=>counts[i]<12||!baseline[i]?null:
      Math.round(clamp(10*Math.log10(baseline[i]/Math.max(a,1e-15)),-15,90)*100)/100));
  }
  send('comparison',{from:from/sr,to:to/sr,report:{players:count,strength,counts,trials}});
}
