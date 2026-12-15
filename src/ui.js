'use strict';
const $=id=>document.getElementById(id);
const icons={
 help:'<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 0 1 5 0c0 2-2.5 2-2.5 4m0 3v.15"/>',
 download:'<path d="M12 3v12m-5-5 5 5 5-5M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4"/>',
 play:'<path d="M7 4.8a.9.9 0 0 1 1.35-.8l11.1 7.2a.95.95 0 0 1 0 1.6L8.35 20A.9.9 0 0 1 7 19.2Z" fill="currentColor" stroke="none"/>',
 pause:'<path d="M8 5v14m8-14v14" stroke-width="4"/>',
 lock:'<rect x="5" y="10" width="14" height="11" rx="2.6"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2"/>',
 audio:'<path d="M2 11v3m4-8v12m4-15v18m4-12v7m4-10v13m4-9v4"/>',
 score:'<path d="M4 8V4a2 2 0 0 1 2-2h9l5 5v13a2 2 0 0 1-2 2H9M15 2v5h5M8 17V11l7-1v5"/><ellipse cx="5.9" cy="17.5" rx="2.1" ry="1.7"/><ellipse cx="12.9" cy="15.5" rx="2.1" ry="1.7"/>',
 headphones:'<path d="M3 16v-4a9 9 0 1 1 18 0v4"/><rect x="3" y="13" width="5" height="8" rx="2"/><rect x="16" y="13" width="5" height="8" rx="2"/>',
 wave:'<path d="M3 10v4m4.5-8v12M12 2v20m4.5-15v10M21 10v4"/>',
 chevron:'<path d="m6 9 6 6 6-6"/>',
 reset:'<path d="M4 10a8 8 0 1 1 1 7M4 4v6h6"/>',
 close:'<path d="M5 5l14 14M5 19 19 5"/>',
 ok:'<circle cx="12" cy="12" r="10"/><path d="m7 12 3 3 7-7"/>',
 alert:'<path d="M10.6 4a1.6 1.6 0 0 1 2.8 0l8 14A1.7 1.7 0 0 1 20 21H4a1.7 1.7 0 0 1-1.4-3Z"/><path d="M12 10v4m0 3v.15"/>',
 info:'<circle cx="12" cy="12" r="9.5"/><path d="M12 11v5m0-9v.2"/>'
};
const icon=k=>'<svg aria-hidden="true" viewBox="0 0 24 24" width="19" height="19" stroke="currentColor" fill="none" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round">'+icons[k]+'</svg>';
document.querySelectorAll('[data-icon]').forEach(el=>el.innerHTML=icon(el.dataset.icon));
const time=(sec,tenths=false)=>{
 const s=Math.max(0,tenths?Math.round(sec*10):Math.floor(sec*10+.0001));
 return Math.floor(s/600)+':'+String(Math.floor(s/10)%60).padStart(2,'0')+(tenths?'.'+s%10:'');
};
const bytes=data=>Uint8Array.from(atob(data),c=>c.charCodeAt(0));
const workerURL=URL.createObjectURL(new Blob([bytes(WORKER_BINARY)],{type:'text/javascript'}));
let audioFile=null,scoreFile=null,score=null,session=0,worker=null,busy='',passes=2,match=null,rendered=null,saveURL=null,isSample=false;
let omrJob=null,omrTimer=null,omrMovements=[];
function clearMovements(){omrMovements=[];$('omrMovements').hidden=true;$('omrMovement').replaceChildren();}
function showMovements(){const select=$('omrMovement');select.replaceChildren(...omrMovements.map((m,i)=>new Option(m.file.name+' · '+m.parsed.bars+' measures',String(i))));$('omrMovements').hidden=omrMovements.length<2;}
$('omrMovement').onchange=()=>{const m=omrMovements[Number($('omrMovement').value)];if(!m)return;unload();scoreFile=m.file;score=m.parsed;updateNames();setParts();controls();if(audioFile)analyze();else info(score.names.length+' parts · '+score.bars+' measures. Choose the matching MP3.');};
function stopOmrTimer(){clearInterval(omrTimer);omrTimer=null;}
let cursor=0,mode='original',ctx,playing=false,token=0,clockZero=null,animation=null,sources=[],gainA,gainB,nextSend=0,pending=false;
const duration=()=>match?match.end-match.start:0;
const segment=()=>rendered?[rendered.from,rendered.to]:[0,duration()];
function info(text,success=false){$('hint').textContent=text;$('hint').classList.toggle('success',success)}
function status(text){
  $('error').hidden=!text;
  $('errorText').textContent=text||'';
  $('retry').hidden=!(score&&audioFile);
}
function controls(){
  $('progress').hidden=!busy;
  $('progress').classList.toggle('omr-reading',busy==='omr');
  $('cancel').hidden=!busy;
  $('make').hidden=!!busy||!!saveURL;
  $('preview').hidden=!!busy||!!saveURL;
  $('preview').disabled=$('make').disabled=!match||!!busy;
  $('download').hidden=!saveURL;
  $('reset').hidden=!(audioFile||scoreFile||busy);
  $('privacy').hidden=!$('reset').hidden;
  $('listen').hidden=!match;
  $('monitor').hidden=!rendered;
  $('toggle').disabled=$('seek').disabled=!!busy;
  $('part').disabled=!score||busy==='render';
  $('strength').disabled=busy==='render';
  $('passes').querySelectorAll('button').forEach(el=>el.disabled=busy==='render');
  $('sampleNote').hidden=!isSample;
  $('compare').disabled=$('chat').disabled=!!busy;
  if(busy==='compare')$('strength').disabled=$('part').disabled=true;
  if(busy==='compare')for(const b of $('passes').children)b.disabled=true;
}
function showProgress(text,value){
  $('phase').textContent=text;
  const bar=$('progress').querySelector('progress');
  if(value==null){bar.removeAttribute('value');$('percent').textContent='';}
  else{bar.value=value;$('percent').textContent=Math.round(value*100)+'%';}
}
function updateNames(){
  for(const [key,f] of [['audio',audioFile],['score',scoreFile]]){
    const name=f?f.name:(key==='audio'?'Drop an MP3 here':'Drop a PDF, image or MusicXML here');
    $(key+'Name').textContent=name;$(key+'Name').title=name;
    $(key+'Choose').textContent=f?'Replace':(key==='audio'?'Choose MP3':'Choose score');
    $(key+'Zone').classList.toggle('filled',!!f);
  }
}
function setParts(){
  const opts=score?score.names:['Load a score first'];
  $('part').replaceChildren(...opts.map((s,i)=>new Option(s,String(i))));
}
function discard(){
  stop();rendered=null;
  if(saveURL)URL.revokeObjectURL(saveURL);
  saveURL=null;$('download').removeAttribute('href');
  setMode('original');
}
function unload(){
  stopOmrTimer();omrJob?.abort();omrJob=null;
  resetTrials();session++;worker?.terminate();worker=null;discard();busy='';cursor=0;match=null;status('');
}
function reset(){
  unload();clearMovements();isSample=false;audioFile=scoreFile=score=null;
  updateNames();setParts();controls();setPasses(2);$('strength').value=94;strengthChanged();
  info('Choose both files to match the score to the recording.');
}
function clearResult(){
  if(!rendered||busy)return;
  discard();worker?.postMessage({action:'clear'});controls();paint();
  info('Settings changed. Preview again or create the full track.');
}
function setPasses(n){
  if(n!==passes)clearResult();
  passes=n;
  for(const b of $('passes').children)b.setAttribute('aria-pressed',Number(b.textContent)===passes);
}
function strengthChanged(){
  resetTrials();
  $('pct').textContent=$('strength').value+'%';
  $('strength').style.setProperty('--amount',(($('strength').value-10)/.90)+'%');
  clearResult();
}
async function load(files,demo=false){
  const audio=files.find(f=>/\.mp3$/i.test(f.name)||f.type==='audio/mpeg');
  const xml=files.find(f=>/\.(mxl|xml|musicxml|pdf|png|jpe?g|tiff?)$/i.test(f.name));
  if(!audio&&!xml){status('Choose an MP3, PDF, scan or MusicXML score.');return}
  unload();const id=session;
  if(isSample&&!demo){audioFile=scoreFile=score=null;setParts()}
  isSample=demo;
  if(audio)audioFile=audio;
  if(xml){clearMovements();scoreFile=xml;score=null;setParts()}
  updateNames();controls();
  if(scoreFile&&!score){
    info('Reading parts from the score…');
    try{
      let source=scoreFile,recognized=null;
      if(/\.(pdf|png|jpe?g|tiff?)$/i.test(source.name)){
        const csrf=document.querySelector('meta[name="pm-local"]')?.content;
        if(!csrf)throw new Error('PDF recognition needs the local Mac edition with Audiveris installed. You can still import MusicXML here.');
        omrJob=new AbortController();busy='omr';controls();showProgress('Audiveris is reading the score',null);
        info('Reading notation locally with Audiveris…');
        const readingSince=Date.now(),signal=omrJob.signal;
        const refresh=async()=>{
          try{
            const r=await fetch('/score-engine/progress',{headers:{'X-Part-Minus':csrf},signal,cache:'no-store'});
            const p=(await r.json()).progress;
            if(id!==session||busy!=='omr'||signal.aborted)return;
            const sec=Math.floor((Date.now()-readingSince)/1000);
            const detail=p?.total?String(p.completed)+' of '+p.total+' pages completed':p?.completed?String(p.completed)+' pages completed':'Working';
            const bar=$('progress').querySelector('progress');
            if(Number.isFinite(p?.fraction)&&p.fraction>0){bar.value=p.fraction;}else bar.removeAttribute('value');
            $('percent').textContent=(p?.fraction>0?'~'+Math.round(p.fraction*100)+'% · ':'')+detail+' · '+Math.floor(sec/60)+':'+String(sec%60).padStart(2,'0');
            if(p?.message)info((p.page?'Page '+p.page+' · ':'')+p.message);

          }catch{}
        };
        omrTimer=setInterval(refresh,1000);
        const response=await fetch('/score-engine/recognize',{method:'POST',headers:{
          'Content-Type':'application/octet-stream','X-Part-Minus':csrf,'X-Score-Extension':source.name.split('.').pop().toLowerCase(),'X-Score-Name':encodeURIComponent(source.name)
        },body:source,signal:omrJob.signal});
        if(!response.ok){const err=await response.json().catch(()=>({}));throw new Error(err.error||'Audiveris recognition failed.')}
        const result=await response.json();
        if(id!==session)return;
        stopOmrTimer();showProgress('Importing MusicXML',1);
        const folder=result.savedFolder;
        if(folder){$('omrNote').textContent='MusicXML saved in '+folder;$('omrNote').title=folder;}
        const movements=[],errors=[];
        for(const entry of result.exports||[]){
          if(id!==session)return;
          try{
            const f=new File([bytes(entry.base64)],entry.name);
            const parsed=await parseScore(await f.arrayBuffer());
            movements.push({file:f,parsed});
          }catch(e){errors.push(entry.name+': '+e.message);}
        }
        if(id!==session)return;
        if(!movements.length)throw Error('Audiveris exported scores, but none could be read. '+errors.join('; '));
        omrMovements=movements;showMovements();
        if(errors.length)$('omrNote').textContent+=' · '+errors.length+' export(s) could not be read.';
        source=movements[0].file;recognized=movements[0].parsed;
        scoreFile=source;updateNames();busy='';omrJob=null;controls();
      }
      const parsed=recognized||await parseScore(await source.arrayBuffer());
      if(id!==session)return;
      score=parsed;setParts();controls();
    }catch(e){
      if(id!==session)return;
      stopOmrTimer();busy='';omrJob=null;status(e.message);info('Choose a new score to continue.');controls();return;
    }
  }
  if(id!==session)return;
  if(audioFile&&score)analyze();
  else if(score)info(score.names.length+' parts · '+score.bars+' measures. Choose the matching MP3.');
  else info('Choose the score to identify the players.');
}
function analyze(){
  unload();const id=session;
  busy='analyze';controls();showProgress('Reading the recording',0);
  info('Looking for the passage covered by both files.');
  try{worker=new Worker(workerURL)}catch(e){failure('Cannot start the audio engine. Open the saved app in a current desktop browser.');return}
  worker.onerror=e=>{if(id===session)failure(e.message||'The audio engine stopped. Try a shorter recording or use a desktop browser.')};
  worker.onmessage=({data})=>{
    if(id!==session)return;
    if(data.type==='progress'){
      showProgress(data.text,data.value);
      if(busy==='compare')$('testStatus').textContent=data.text+' · '+Math.round(100*data.value)+'%';
    }
    else if(data.type==='comparison'||(data.type==='failure'&&data.action==='compare'))finishTrials(data);
    else if(data.type==='ready')ready(data);
    else if(data.type==='done')complete(data);
    else if(data.type==='chunk')enqueue(data);
    else if(data.type==='failure')failure(data.message);
  };
  worker.postMessage({action:'analyze',file:audioFile,score});
}
function failure(message){
  unload();controls();status(message);info('Replace a file or try the match again.');
}
function revealActions(){
  const box=document.querySelector('.settings');
  if(box.getBoundingClientRect().bottom>innerHeight)box.scrollIntoView({block:'end',behavior:'instant'});
}
function displayPitch(p){
  $('pitchInfo').open=false;
  $('pitchInfo').hidden=!p;
  if(!p)return;
  const fixed=x=>x.toFixed(1),hzText=x=>fixed(x)+' Hz';
  const cents=Math.round(p.cents*10)/10;
  const shift=(cents>0?'+':'')+fixed(cents)+(Math.abs(cents)===1?' cent':' cents');
  $('reference').textContent='Automatic tuning · A4 ≈ '+hzText(p.hz)+(p.confident?' ('+shift+')':' · low confidence');
  $('pitchChart').hidden=!p.confident;
  if(!p.confident){
    $('pitchExplanation').textContent='Too few clear, separate notes to estimate each player reliably. The filter uses the available pitch evidence from the recording.';
    return;
  }
  const range=hzText(p.low)+' to '+hzText(p.high);
  $('pitchExplanation').textContent='The line shows the ensemble’s estimated A4 through the matched passage. The dashed line marks its overall tuning. Each filter follows individual players without retuning the audio.';
  const high=Math.ceil(Math.max(p.hz+.45,...p.trace)+.1),low=Math.floor(Math.min(p.hz-.45,...p.trace)-.1);
  const y=v=>88*(high-v)/(high-low);
  $('pitchMax').textContent=high+' Hz';$('pitchMin').textContent=low+' Hz';
  $('pitchGraph').setAttribute('aria-label','Estimated tuning over time. The middle 80 percent of the estimates range from '+range+'.');
  $('pitchMean').setAttribute('d','M0 '+y(p.hz)+' H800');
  $('pitchTrace').setAttribute('d',p.trace.map((v,i)=>(i?'L':'M')+fixed(800*i/Math.max(1,p.trace.length-1))+' '+fixed(y(v))).join(' '));
  $('pitchLength').textContent=time(duration());
  $('pitchParts').replaceChildren();
  p.individual.forEach((value,i)=>{
    const li=document.createElement('li'),name=document.createElement('b');
    name.textContent=score.names[i];li.append(name,value===null?' · using ensemble estimate':' ≈ '+hzText(value));
    $('pitchParts').append(li);
  });
}
function ready(data){
  match=data;busy='';controls();
  displayPitch(data.pitch);
  const a=data.measures,first=a[0]?.num,last=a.at(-1)?.num;
  const barInfo=a.length?' · mm. '+first+'–'+last:'';
  $('matchInfo').textContent=time(data.start,true)+' – '+time(data.end,true)+' of '+time(data.duration,true);
  $('timelineInfo').textContent=score.names.length+' parts'+barInfo+(data.repeats?' · repeat detected':'')+' · '+(data.sr/1000)+' kHz · '+time(duration(),true)+' matched';
  $('seek').max=duration();cursor=0;paint();revealActions();
  info(data.agreement<.74?'Some passages are uncertain. Check a preview before exporting.':'Click the waveform to choose where your preview begins.');
}
function run(preview){
  if(!match||busy)return;
  stop();discard();status('');busy='render';controls();
  if(preview)openAudio();
  showProgress('Preparing the recording',0);
  info((preview?'Previewing ':'Processing ')+score.names[Number($('part').value)]+' · '+passes+' '+(passes===1?'pass':'passes'));
  worker.postMessage({action:'render',part:Number($('part').value),strength:Number($('strength').value),offset:cursor,preview,passes});
}
function complete(data){
  busy='';rendered=data;
  cursor=data.preview?data.from:0;
  setMode('mix');
  if(data.file){
    saveURL=URL.createObjectURL(data.file);
    const clean=s=>s.replace(/[^\p{L}\p{N}_-]+/gu,'-').slice(0,90).replace(/-+$/,'');
    $('download').download=clean(audioFile.name.replace(/\.mp3$/i,''))+'-minus-'+clean(score.names[$('part').value])+'-'+passes+(passes===1?'-pass':'-passes')+'.mp3';
    $('download').href=saveURL;
    info('Your track is ready. Change a setting to make another version.',true);
    $('clipState').textContent='Full track · '+(data.file.size/1e6).toFixed(1)+' MB';
  }else{
    $('clipState').textContent='Preview · '+time(data.from)+' – '+time(data.to);
    info('Switch tracks to compare. Create MP3 will use the full matched passage.');
  }
  controls();paint();
  revealActions();if(data.preview)startPlay();
}
function paint(){
  if(!match)return;
  const wave=$('wave'),g=wave.getContext('2d'),{width:w,height:h}=wave,values=match.waveform;
  g.clearRect(0,0,w,h);
  const at=cursor/duration();
  if(rendered?.preview){
    g.fillStyle='#e9efff';g.fillRect(rendered.from/duration()*w,0,(rendered.to-rendered.from)/duration()*w,h);
  }
  const bars=360;
  for(let i=0;i<bars;i++){
    const x=i/bars,v=Math.max(.045,values[Math.floor(x*values.length)]);
    g.fillStyle=x<=at?'#344ece':'#9baae0';
    g.fillRect(x*w,(1-v)*h/2,3.7,h*v);
  }
  g.fillStyle='#1f3182';g.fillRect(Math.min(w-3,at*w),0,3,h);
  $('seek').value=cursor;
  $('seek').setAttribute('aria-valuetext',time(cursor)+' of '+time(duration()));
  $('clock').textContent=time(cursor)+' / '+time(duration());
}
function openAudio(){
  if(!ctx)ctx=new AudioContext();
  if(ctx.state==='suspended')ctx.resume();
}
function setMode(next){
  mode=next;
  for(const el of $('modes').children)el.setAttribute('aria-pressed',el.dataset.mode===mode);
  if(gainA&&gainB){
    gainA.gain.setTargetAtTime(mode==='mix'?0:1,ctx.currentTime,.009);
    gainB.gain.setTargetAtTime(mode==='mix'?1:mode==='removed'?-1:0,ctx.currentTime,.009);
  }
}
function tick(){
  if(!playing)return;
  if(clockZero!==null){
    cursor=Math.min(segment()[1],Math.max(cursor,ctx.currentTime-clockZero));
    if(cursor>=segment()[1]-.001){stop();cursor=segment()[0];paint();return}
    if(!pending&&nextSend-cursor<3&&nextSend<segment()[1]-.0001)requestChunk();
    paint();
  }
  animation=requestAnimationFrame(tick);
}
function requestChunk(){
  pending=true;
  worker.postMessage({action:'listen',start:nextSend,length:Math.min(9,segment()[1]-nextSend),token,mode:rendered?'mix':'original'});
}
// Request bounded chunks. Both streams share a clock and a gain ramp, so
// changing the monitoring mode during playback does not seek or restart.
function enqueue(data){
  if(!playing||data.token!==token)return;
  pending=false;
  if(!data.frames){nextSend=segment()[1];return}
  const {a,b,start,sr,frames}=data;
  if(clockZero===null||clockZero+start<ctx.currentTime)clockZero=ctx.currentTime+.045-start;
  const playAt=clockZero+start;
  function schedule(ch,dest){
    const buffer=ctx.createBuffer(ch.length,frames,sr);
    ch.forEach((c,i)=>buffer.copyToChannel(c,i));
    const node=ctx.createBufferSource();node.buffer=buffer;node.connect(dest);node.start(playAt);
    sources.push(node);node.onended=()=>{sources=sources.filter(n=>n!==node)};
  }
  schedule(a,gainA);if(b)schedule(b,gainB);
  nextSend=start+frames/sr;
}
function startPlay(){
  if(!match||busy||playing)return;
  openAudio();const [lo,hi]=segment();
  if(cursor<lo||cursor>hi-.045)cursor=lo;
  playing=true;token++;nextSend=cursor;clockZero=null;
  gainA=ctx.createGain();gainB=ctx.createGain();
  gainA.gain.value=mode==='mix'?0:1;
  gainB.gain.value=mode==='mix'?1:mode==='removed'?-1:0;
  gainA.connect(ctx.destination);gainB.connect(ctx.destination);
  $('toggle').innerHTML=icon('pause');$('toggle').setAttribute('aria-label','Pause');
  requestChunk();tick();
}
function stop(){
  if(animation!==null)cancelAnimationFrame(animation);animation=null;
  playing=false;token++;pending=false;
  for(const node of sources){try{node.stop()}catch{}}
  sources=[];gainA?.disconnect();gainB?.disconnect();gainA=gainB=null;clockZero=null;
  $('toggle').innerHTML=icon('play');$('toggle').setAttribute('aria-label','Play');
}
let restart=false;
$('seek').oninput=()=>{
  restart=restart||playing;stop();cursor=Number($('seek').value);
  if(rendered?.preview&&(cursor<rendered.from||cursor>rendered.to))clearResult();
  paint();
};
$('seek').onchange=()=>{if(restart)startPlay();restart=false};
$('toggle').onclick=()=>playing?stop():startPlay();
$('modes').onclick=e=>{const m=e.target.closest('button')?.dataset.mode;if(m)setMode(m)};
$('part').onchange=()=>{resetTrials();clearResult()};
$('strength').oninput=strengthChanged;
$('passes').onclick=e=>{if(e.target.tagName==='BUTTON')setPasses(Number(e.target.textContent))};
$('preview').onclick=()=>run(true);$('make').onclick=()=>run(false);
$('reset').onclick=reset;$('retry').onclick=analyze;
$('cancel').onclick=()=>{unload();controls();info('Processing canceled. Your source files are unchanged.');status('Ready to match the files again.')};
$('about').onclick=()=>$('reader').showModal();
$('readerClose').onclick=()=>$('reader').close();
$('guide').onclick=()=>$('help').showModal();$('close').onclick=()=>$('help').close();
$('help').onclick=e=>{if(e.target===$('help'))$('help').close()};
for(const key of ['audio','score']){
  const input=$(key+'File'),zone=$(key+'Zone');
  input.onchange=()=>{const files=Array.from(input.files);input.value='';if(files.length)load(files)};
  zone.ondragenter=()=>zone.classList.add('over');
  zone.ondragleave=()=>zone.classList.remove('over');
}
document.ondragover=e=>e.preventDefault();
document.ondrop=e=>{
  e.preventDefault();document.querySelectorAll('.over').forEach(x=>x.classList.remove('over'));
  if(e.dataTransfer.files.length)load(Array.from(e.dataTransfer.files));
};
$('sample').onclick=()=>{
  load([new File([bytes(DEMO_AUDIO)],'Andante in D.mp3',{type:'audio/mpeg'}),new File([bytes(DEMO_SCORE)],'String quartet.mxl')],true);
};
if(location.protocol==='file:')$('offline').hidden=true;
if(document.querySelector('meta[name="pm-local"]'))$('omrNote').textContent='PDF and scan recognition runs locally with Audiveris. Check the recognized parts and matched passage before filtering.';
controls();
