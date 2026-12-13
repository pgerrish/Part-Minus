// MusicXML partwise reader. Durations are in quarter notes, including pickups.
// Resolve the XML inside a compressed score without unpacking it on disk.
const limitXML = 36 * 1024 * 1024;
function xmlDoc(bytes) {
  let encoding = bytes[0] === 255 ? 'utf-16le' : bytes[0] === 254 ? 'utf-16be' : 'utf-8';
  const xml = new TextDecoder(encoding).decode(bytes);
  if (/<!ENTITY/i.test(xml)) throw Error('This score has unsupported XML entity definitions.');
  let doc;
  try { doc = new DOMParser().parseFromString(xml, 'application/xml') } catch {}
  if(!doc || doc.getElementsByTagName('parsererror').length) throw Error('The score contains invalid MusicXML. Export it as a new MXL file.');
  return doc.documentElement;
}
const children = (el,tag) => el ? Array.from(el.childNodes).filter(e=>e.nodeType===1 && (!tag || e.localName===tag)) : [];
const one = (el,tag) => children(el,tag)[0];
const value = (el,tag,def='') => one(el,tag)?.textContent?.trim() || def;
const deep = (el,tag) => Array.from(el.getElementsByTagNameNS('*',tag));
async function scoreRoot(ab) {
  const u = new Uint8Array(ab), v = new DataView(ab);
  if (ab.byteLength > limitXML) throw Error('Choose a MusicXML file smaller than 36 MB.');
  if (u[0]!==80 || u[1]!==75) return xmlDoc(u);
  const short=i=>v.getUint16(i,true), long=i=>v.getUint32(i,true);
  let end=u.length-22;
  for (;end>=Math.max(u.length-65557,0) && long(end)!==0x06054b50;end--){}
  if(end<0||long(end)!==0x06054b50) throw Error('Incomplete MXL archive. Try exporting the score again.');
  const files=new Map();
  for(let k=0,i=long(end+16);k<short(end+10);k++){
    if(long(i)!==0x02014b50) throw Error('Cannot read the MXL file directory.');
    const n=short(i+28), name=new TextDecoder().decode(u.subarray(i+46,i+46+n));
    files.set(name,i);
    i+=46+n+short(i+30)+short(i+32);
  }
  async function read(name){
    const i=files.get(name);
    if(i===undefined) throw Error('No score document found in this MXL.');
    const p=long(i+42), method=short(i+10), at=p+30+short(p+26)+short(p+28), size=long(i+24);
    if(size>limitXML || short(i+8)&1) throw Error('This score is too large or password protected.');
    const compressed=u.subarray(at,at+long(i+20));
    if(method===0) return xmlDoc(compressed);
    if(method!==8 || !globalThis.DecompressionStream) throw Error('Use current Chrome or select uncompressed MusicXML.');
    const stream=new Blob([compressed]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    const out=new Uint8Array(size);
    let pos=0;
    while(true){
      const {done,value}=await stream.read();
      if(done) break;
      if(pos+value.length>size){await stream.cancel();throw Error('Incorrect MXL archive size.')}
      out.set(value,pos); pos+=value.length;
    }
    if(pos!==size) throw Error('Truncated MXL file.');
    return xmlDoc(out);
  }
  let name;
  if(files.has('META-INF/container.xml')){
    const manifest=await read('META-INF/container.xml');
    const roots=deep(manifest,'rootfile');
    name=(roots.find(n=>/musicxml|\.xml$/i.test(n.getAttribute('full-path')))||roots[0])?.getAttribute('full-path');
  }
  if(!files.has(name)) name=Array.from(files.keys()).find(s=>!/^META-INF/i.test(s)&&/\.(xml|musicxml)$/i.test(s));
  return read(name);
}
async function parseScore(ab){
  const root=await scoreRoot(ab);
  if(root.localName!=='score-partwise')throw Error('Please export a partwise MusicXML score with a separate part for each player.');
  const parts=children(root,'part');
  if(parts.length<2 || parts.length>8) throw Error('Use a full ensemble score with a separate MusicXML part for each player.');
  const labels=new Map(children(one(root,'part-list'),'score-part').map(p=>[p.getAttribute('id'),value(p,'part-name')||value(one(p,'score-instrument'),'instrument-name')]));
  const names=parts.map((p,i)=>labels.get(p.getAttribute('id'))||'Part '+(i+1));
  names.forEach((s,i)=>{if([...labels.values()].filter(x=>x===s).length>1)names[i]=s+' '+Array.from(labels.values()).slice(0,i+1).filter(x=>x===s).length});
  const title=value(one(root,'work'),'work-title')||value(root,'movement-title')||deep(root,'credit-words')[0]?.textContent.trim()||'MusicXML score';
  const bars=[], steps={C:0,D:2,E:4,F:5,G:7,A:9,B:11};
  for(let part=0;part<parts.length;part++){
    let division=1,transpose=0,meter=4;
    for(const [idx,m] of children(parts[part],'measure').entries()){
      const bar=bars[idx] ||= {num:m.getAttribute('number')||String(idx+1),length:0,events:[]};
      let pos=0,prev=0,high=0;
      for(const e of children(m)){
        switch(e.localName){
          case 'attributes':{
            division=+value(e,'divisions',division);
            if(!(division>0))throw Error('Invalid MusicXML division.');
            const t=one(e,'transpose'), sig=one(e,'time');
            if(t)transpose=+value(t,'chromatic',0)+12*Number(value(t,'octave-change',0));
            if(sig&&one(sig,'beats'))meter=value(sig,'beats').split('+').reduce((x,y)=>x+Number(y),0)*4/Number(value(sig,'beat-type',4));
            break;
          }
          case 'barline':{
            const r=one(e,'repeat'), ending=one(e,'ending');
            if(r?.getAttribute('direction')==='forward')bar.open=true;
            if(r?.getAttribute('direction')==='backward')bar.close=Math.max(2,Math.min(4,Number(r.getAttribute('times'))||2));
            if(ending){
              if(ending.getAttribute('type')==='start')bar.ending=(ending.getAttribute('number')||'1').match(/\d+/g)?.map(Number);
              else bar.endEnding=true;
            }
            break;
          }
          case 'backup':pos=Math.max(0,pos-(+value(e,'duration')/division)); break;
          case 'forward':pos+=+value(e,'duration')/division; break;
          case 'note':{
            if(one(e,'grace'))break;
            const d=+value(e,'duration')/division, chord=!!one(e,'chord'), start=chord?prev:pos;
            const pit=one(e,'pitch');
            if(pit && d>0){
              const n=12*(+value(pit,'octave')+1)+steps[value(pit,'step')]+Number(value(pit,'alter',0))+transpose;
              if(n>=21&&n<=112){
                const tied=children(e,'tie').some(x=>x.getAttribute('type')==='stop')||deep(e,'tied').some(x=>x.getAttribute('type')==='stop');
                bar.events.push({p:part,n,b:start,e:start+d,tied,voice:value(e,'voice','1')});
              }
            }
            high=Math.max(high,start+d);
            if(!chord){prev=pos;pos+=d}
            break;
          }
        }
        high=Math.max(high,pos);
      }
      bar.length=Math.max(bar.length,high||meter);
      if(!Number.isFinite(bar.length) || bar.length>256 || !(bar.length>0)) throw Error('Cannot read the time values at measure '+bar.num+'.');
    }
  }
  if(!bars.length||bars.length>4000)throw Error('Choose one movement, with up to 4,000 measures.');
  let ending=null,stack=[],pairs=[];
  for(let i=0;i<bars.length;i++){
    const b=bars[i];
    if(b.ending)ending=b.ending;
    b.volta=ending;
    if(b.endEnding)ending=null;
    if(b.open)stack.push(i);
    if(b.close){
      const first=stack.pop()??0;
      b.pair=pairs.length;
      pairs.push({first,last:i,count:b.close});
    }
  }
  // Build alternatives for a played or omitted written repeat. First endings
  // are skipped on the last traversal. Re-evaluate notes at every jump.
  const variants=[],seen=new Set();
  const count=pairs.length;
  const masks=count<=2?Array.from({length:1<<count},(_,i)=>i):[0,-1,1,-2];
  for(const mask of masks){
    let i=0,turn=1,visits=0;const order=[],loops=pairs.map(()=>1);
    while(i<bars.length && ++visits<=bars.length*6){
      const b=bars[i];
      const here=pairs.findIndex(x=>x.first===i);
      if(here>=0)turn=(mask&(1<<here))?loops[here]:pairs[here].count;
      if(!b.volta||b.volta.includes(turn))order.push(i);
      if(b.close){
        const j=b.pair;
        if((mask&(1<<j)) && loops[j]<b.close){
          turn=++loops[j]; i=pairs[j].first;continue;
        }
        turn=b.close;
      }
      i++;
    }
    const key=order.join(',');
    if(seen.has(key))continue;
    seen.add(key);
    let q=0; const notes=[],measures=[],latest=new Map();
    for(const idx of order){
      const bar=bars[idx];
      measures.push({q,num:bar.num});
      for(const ev of bar.events){
        const k=ev.p+'_'+ev.n+'_'+ev.voice, last=latest.get(k);
        if(ev.tied&&last&&Math.abs(last.e-(q+ev.b))<0.005)last.e=q+ev.e;
        else {const n={p:ev.p,n:ev.n,b:q+ev.b,e:q+ev.e};notes.push(n);latest.set(k,n)}
      }
      q+=bar.length;
    }
    notes.sort((a,b)=>a.b-b.b);
    if(notes.length && q>=2)variants.push({q,notes,measures,repeats:order.length>bars.length});
  }
  if(!variants.length)throw Error('No playable notes were found in this score.');
  return {title,names,bars:bars.length,variants};
}
if(typeof module!=='undefined'&&module.exports)module.exports={parseScore};
