// Stream through the MP3 for alignment. Only the matched interval is subsequently
// decoded to full-rate stereo. Even a complete concert need not live in RAM.
const send=(type,payload={},transfers=[])=>postMessage({type,...payload},transfers);
let lastUpdate=0;
function update(value,text){
  const now=Date.now();
  if(value!==0&&value!==1&&now-lastUpdate<90)return;
  lastUpdate=now;send('progress',{value,text});
}
let source, mapping, spatial, sr, origin, count, result;
async function decodeChunks(file,receive){
  const decoder=new self['mpg123-decoder'].MPEGDecoder();
  await decoder.ready;
  let off=0,rate=0,bad=0;
  const size=98304;
  try{
    for(let i=0;i<file.size;i+=size){
      const data=new Uint8Array(await file.slice(i,i+size).arrayBuffer());
      const {channelData,samplesDecoded,sampleRate,errors}=decoder.decode(data);
      bad+=errors?.length||0;
      if(bad>80) throw Error('Too many damaged audio frames. Export a fresh MP3 and try again.');
      if(!samplesDecoded)continue;
      if(rate&&rate!==sampleRate)throw Error('The MP3 changes sample rate. Export at a single sample rate.');
      rate=sampleRate;
      if(receive(channelData,sampleRate,off,i/file.size)===false)break;
      off+=samplesDecoded;
    }
  }finally{decoder.free()}
  if(!rate)throw Error('Could not read an MPEG recording. Choose an MP3 audio file.');
  return {rate,samples:off};
}
async function scan(file){
  let pieces=[],written=0,sum=0,k=0;
  const info=await decodeChunks(file,([a,b=a],rate,start,fraction)=>{
    if(rate<11025)throw Error('This MP3 has a low sample rate. Use a recording at 11.025 kHz or higher.');
    const block=new Float32Array(Math.ceil(a.length*11025/rate)+2);let j=0;
    for(let i=0;i<a.length;i++){
      sum+=.5*(a[i]+b[i]);k++;
      if((start+i+1)*11025>=(written+j+1)*rate){
        block[j++]=sum/k;k=0;sum=0;
      }
    }
    pieces.push(block.subarray(0,j));written+=j;
    if(written>11025*3*3600)throw Error('Choose a recording under three hours long.');
    update(.25*fraction,'Reading the recording');
  });
  const mono=new Float32Array(written);
  let base=0;
  for(const a of pieces){mono.set(a,base);base+=a.length}
  pieces=null;
  return {mono,...info};
}
async function prepare(file,score){
  update(0,'Reading the recording');
  let stream=await scan(file);
  const duration=stream.samples/stream.rate;
  sr=stream.rate;count=score.names.length;
  mapping=align(null,score,(p,t)=>update(.25+p*.59,t),()=>{},stream.mono);
  stream=null;
  const from=Math.max(0,Math.floor(mapping.start*sr)),to=Math.floor(mapping.end*sr);
  if(to<=from || to-from<sr*2)throw Error('The common passage is too short to export.');
  origin=from/sr;
  source=null;result=null;spatial=null;
  await decodeChunks(file,(ch,rate,off)=>{
    if(off>=to)return false;
    const a=Math.max(from,off),b=Math.min(to,off+ch[0].length);
    if(b>a){
      if(!source)source=ch.map(()=>new Float32Array(to-from));
      for(let c=0;c<source.length;c++)source[c].set((ch[c]||ch[0]).subarray(a-off,b-off),a-from);
    }
    update(.84+.15*off/to,'Keeping only the matched passage');
  });
  if(!source)throw Error('Could not read the matched audio.');
  const waveform=new Float32Array(1120),l=source[0],r=source[1]||l,bin=l.length/waveform.length;
  for(let j=0;j<waveform.length;j++){
    let e=0;
    for(let i=Math.floor(j*bin);i<Math.floor((j+1)*bin);i+=6)e+=l[i]*l[i]+r[i]*r[i];
    waveform[j]=Math.pow(e/(2*bin/6),.27);
  }
  const peak=quantile(waveform,.995);
  for(let j=0;j<waveform.length;j++)waveform[j]=Math.min(1,waveform[j]/(peak||1));
  send('ready',{start:origin,end:to/sr,duration,sr,waveform,pitch:mapping.pitch,agreement:mapping.agreement,repeats:mapping.repeats,measures:mapping.measures,voices:count});
}
let mp3;
async function encode(audio,rate,report=()=>{}){
  if(!mp3){
    const bytes=Uint8Array.from(atob(MP3_BINARY),c=>c.charCodeAt(0));
    mp3=await WasmMediaEncoder.createEncoder('audio/mpeg',bytes);
  }
  const channels=audio.length;
  mp3.configure({sampleRate:rate,channels,bitrate:rate>=32000?(channels===2?256:160):128,outputSampleRate:rate});
  const parts=[],stride=16384,level=safeLevel(audio),len=audio[0].length;
  for(let j=0;j<len;j+=stride){
    const block=audio.map(x=>x.subarray(j,j+stride).map((v,i)=>{
      const edge=Math.min(1,(i+j)/(.009*rate),(len-i-j-1)/(.035*rate));
      return level*edge*v;
    }));
    parts.push(mp3.encode(block).slice());
    if(j%(stride*16)===0)report(j/len);
  }
  parts.push(mp3.finalize().slice());
  return new Blob(parts,{type:'audio/mpeg'});
}
async function render({part,passes,strength,offset,preview}){
  if(!source)throw Error('Load the recording and score first.');
  if(!Number.isInteger(passes)||passes<1||passes>5||!Number.isFinite(strength)||strength<10||strength>100)
    throw Error('Check the filter strength and choose one to five passes.');
  if(!mapping.notes.some(n=>n.p===part))throw Error('That part has no notes in the matched passage.');
  result=null;
  const end=source[0].length,from=preview?Math.max(0,Math.min(Math.round(sr*offset),end-sr*20)):0;
  const to=preview?Math.min(end,from+sr*20):end;
  if(!spatial){
    update(0,'Learning the stereo position of each part');
    spatial=stereoModel(source,sr,origin,mapping,count,f=>update(f*.13,'Learning the stereo position of each part'));
  }
  const stretch=preview?Math.round(sr*.35):0;
  const lo=Math.max(0,from-stretch),hi=Math.min(end,to+stretch);
  let out=source.map(c=>c.subarray(lo,hi));
  const max=preview?1:.76;
  for(let pass=0;pass<passes;pass++){
    out=separatePass(out,sr,origin+lo/sr,mapping,spatial,part,strength/100,pass,
      f=>update(.13+(max-.13)*(pass+f)/passes,'Reducing the part · pass '+(pass+1)+' of '+passes));
  }
  result={from,to,out:out.map(c=>c.subarray(from-lo,to-lo))};
  const file=preview?null:await encode(result.out,sr,f=>update(.76+.24*f,'Encoding the MP3'));
  send('done',{preview,from:from/sr,to:to/sr,file});
}
function listen({start,length,token,mode}){
  let i=Math.floor(start*sr),j=Math.min(source[0].length,i+Math.round(length*sr));
  const mixed=mode!=='original'&&result;
  if(mixed){i=Math.max(i,result.from);j=Math.min(j,result.to)}
  if(j<=i)return send('chunk',{start,token,frames:0});
  const a=source.map(c=>c.slice(i,j)),b=mixed?result.out.map(c=>c.slice(i-result.from,j-result.from)):null;
  send('chunk',{a,b,sr,start:i/sr,token,frames:j-i},a.concat(b||[]).map(c=>c.buffer));
}
self.onmessage=async ({data})=>{
  try{
    if(data.action==='analyze')await prepare(data.file,data.score);
    else if(data.action==='render')await render(data);
    else if(data.action==='listen')listen(data);
    else if(data.action==='compare')comparePasses(data);
    else if(data.action==='clear')result=null;
  }catch(e){send('failure',{action:data.action,message:e?.message||'The audio processing step failed.'})}
};
