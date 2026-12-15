'use strict';
// Shared, dependency-free Audiveris CLI adapter. No network access.
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {spawn}=require('node:child_process');
// Stream logs rather than accumulating them in execFile's limited buffer.
// Recognition has no wall-clock deadline; cancellation still kills the process.
function run(cmd,args,{signal,cwd,onLine}){
  return new Promise((resolve,reject)=>{
    const child=spawn(cmd,args,{signal,cwd,windowsHide:true,stdio:['ignore','pipe','pipe']});
    let failure;
    child.on('error',error=>{failure=error});
    const readers=[child.stdout,child.stderr].map((stream,i)=>{
      stream.on('data',chunk=>(i?process.stderr:process.stdout).write(chunk));
      const lines=require('node:readline').createInterface({input:stream,crlfDelay:Infinity});
      lines.on('line',line=>onLine?.(line));
      return lines;
    });
    child.once('close',(code,reason)=>{
      for(const reader of readers)reader.close();
      if(failure)reject(failure);
      else if(code===0)resolve();
      else reject(new Error('Audiveris exited: '+(reason||code)));
    });
  });
}
const MAX_INPUT=64*1024*1024, MAX_OUTPUT=64*1024*1024;
async function executable(){
  const candidates=[process.env.AUDIVERIS_BIN,
    '/Applications/Audiveris.app/Contents/MacOS/Audiveris',
    '/Applications/Audiveris.app/Contents/MacOS/audiveris',
    path.join(os.homedir(),'Applications/Audiveris.app/Contents/MacOS/Audiveris')];
  for(const dir of (process.env.PATH||'').split(path.delimiter).filter(Boolean))
    for(const name of ['audiveris','Audiveris'])candidates.push(path.join(dir,name));
  for(const candidate of candidates.filter(Boolean)){
    try{await fs.access(candidate,require('node:fs').constants.X_OK);return candidate}catch{}
  }
  throw new Error('Audiveris was not found. Install and open it once, or set AUDIVERIS_BIN to its executable.');
}
async function collect(dir){
  const out=[];
  for(const ent of await fs.readdir(dir,{withFileTypes:true})){
    const full=path.join(dir,ent.name);
    if(ent.isDirectory())out.push(...await collect(full));
    else if(ent.isFile()&&/\.(mxl|musicxml|xml)$/i.test(ent.name))out.push(full);
  }
  return out;
}
const stages=['LOAD','BINARY','SCALE','GRID','HEADERS','STEM_SEEDS','BEAMS','LEDGERS','HEADS','STEMS','REDUCTION','CUE_BEAMS','TEXTS','MEASURES','CHORDS','CURVES','SYMBOLS','LINKS','RHYTHMS','PAGE'];
function progressTracker(onProgress=()=>{},initialTotal=null){
  const finished=new Set(),steps=new Map();let total=initialTotal,page=null,step=null;
  return line=>{
    line=line.replace(/\x1b\[[0-9;]*m/g,'').trim();
    if(!line)return;
    const count=line.match(/\b(\d+)\s+(?:sheets?|pages?)\s+in\b/i)||line.match(/\b(?:book|loaded|loading|contains|created)\b[^#\r\n]*?\b(\d+)\s+(?:sheets?|pages?)\b/i);
    if(count){const n=Number(count[1]);if(n>0&&n<=10000)total=n;}
    const sheet=line.match(/\[[^\]\r\n]*#(\d+)\]/)||line.match(/\b(?:Stub|Sheet|image|page)\s*#\s*(\d+)/i);
    if(sheet){page=Number(sheet[1]);if(page>0&&page<=10000)steps.set(page,Math.max(steps.get(page)||0,1));}
    const end=line.match(/End of sheet step\s+([A-Z_]+)/i)||line.match(/\b(?:completed|finished|end of)\s+(?:step\s+)?([A-Z_]+)\b/i);
    const start=line.match(/\b(?:start(?:ing)?(?: of)?|performing|processing|running)\s+(?:sheet\s+)?(?:step\s+)?([A-Z_]+)\b/i);
    const bracketStep=line.match(/\b(?:performing|processing|starting|reaching)\s*\[([A-Z_]+)\]/i);
    const candidate=(end||start||bracketStep)?.[1]?.toUpperCase();
    if(stages.includes(candidate)){
      step=candidate;
      if(page){const n=stages.indexOf(step)+(end?1:0);steps.set(page,Math.max(steps.get(page)||0,n));if(end&&step==='PAGE')finished.add(page);}
    }
    const done=line.match(/\b(?:End of|Completed|Finished)\s+(?:Stub|Sheet)\s*#?\s*(\d+)/i);
    if(done){const n=Number(done[1]);finished.add(n);steps.set(n,stages.length);page=n;step='PAGE';}
    if(page&&/flagged as invalid/i.test(line)){finished.add(page);steps.set(page,stages.length);}
    let fraction=null;
    if(total&&total>=finished.size){
      fraction=Math.min(.99,[...steps.values()].reduce((a,v)=>a+v,0)/(total*stages.length));
    }
    onProgress({page,step,completed:finished.size,total,fraction,message:line.slice(-220)});
  };
}
async function pageCount(source,extension){
  if(extension!=='pdf')return ['png','jpg','jpeg'].includes(extension)?1:null;
  // PDFKit is built into macOS; obtain the page count independently of the CLI logs.
  if(process.platform!=='darwin')return null;
  const {execFile}=require('node:child_process');
  const code='ObjC.import("PDFKit"); function run(argv){var d=$.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(argv[0])); return String(d.pageCount);}';
  return new Promise(resolve=>execFile('/usr/bin/osascript',['-l','JavaScript','-e',code,source],{timeout:15000},(err,out)=>{
    const n=Number(out?.trim());resolve(!err&&Number.isInteger(n)&&n>0?n:null);
  }));
}
async function recognize(input,extension,{signal,bin,onProgress,originalName='score',exportRoot=path.join(os.homedir(),'Music','Audiveris Exports')}={}){
  extension=String(extension).toLowerCase();
  if(!['pdf','png','jpg','jpeg','tif','tiff'].includes(extension))throw new Error('Unsupported score format.');
  if(!Buffer.isBuffer(input)||!input.length||input.length>MAX_INPUT)throw new Error('Score must be between 1 byte and 64 MiB.');
  const cmd=bin||await executable();
  const work=await fs.mkdtemp(path.join(os.tmpdir(),'score-engine-'));
  try{
    const stem=path.basename(String(originalName),path.extname(String(originalName))).replace(/[^\p{L}\p{N} ._-]/gu,'_').trim().slice(0,100)||'score';
    const safeStem=stem.replace(/^\.+/,'')||'score';
    const source=path.join(work,safeStem+'.'+extension),output=path.join(work,'out');
    await fs.mkdir(output);await fs.writeFile(source,input,{mode:0o600});
    const total=await pageCount(source,extension);
    onProgress?.({page:null,step:null,completed:0,total,fraction:null,message:'Starting Audiveris'});
    try{
      await run(cmd,['-batch','-transcribe','-export','-output',output,'--',source],
        {signal,cwd:work,onLine:progressTracker(onProgress,total)});
    }catch(e){
      if(signal?.aborted)throw new Error('Recognition canceled.');
      throw new Error('Audiveris could not transcribe the score. Check that it opens on this Mac and that the score is readable.');
    }
    const files=await collect(output);
    // Preserve all MusicXML outputs before selecting one for automatic import.
    let savedFolder=null;
    if(files.length){
      await fs.mkdir(exportRoot,{recursive:true,mode:0o700});
      savedFolder=await fs.mkdtemp(path.join(exportRoot,safeStem+'-'));
      for(const file of files){
        const target=path.join(savedFolder,path.relative(output,file));
        await fs.mkdir(path.dirname(target),{recursive:true,mode:0o700});
        await fs.copyFile(file,target);
      }
      console.log('Audiveris exports saved in '+savedFolder);
    }
    // Prefer MXL over an uncompressed copy of the same movement, not over other movements.
    const groups=new Map();
    for(const file of files.sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}))){
      const key=path.relative(output,file).replace(/\.(mxl|musicxml|xml)$/i,'');
      const old=groups.get(key);
      if(!old||/\.mxl$/i.test(file))groups.set(key,file);
    }
    const choices=[...groups.values()];
    if(!choices.length)throw new Error('Audiveris did not export MusicXML.');
    const exports=[];let bytes=0;
    for(const file of choices){
      const stat=await fs.stat(file);
      if(!stat.size)continue;
      bytes+=stat.size;
      if(bytes>MAX_OUTPUT)throw new Error('MusicXML exports exceed 64 MiB; all originals are saved in '+savedFolder);
      const data=await fs.readFile(file),extension=path.extname(file).slice(1).toLowerCase();
      exports.push({name:path.basename(file),extension,data});
    }
    if(!exports.length)throw new Error('MusicXML exports are empty.');
    onProgress?.({page:total,step:'EXPORT',completed:total||0,total,fraction:1,message:'MusicXML exported'});
    return {...exports[0],exports,savedFolder};
  }finally{await fs.rm(work,{recursive:true,force:true})}
}
async function readScore(req){
  const chunks=[];let length=0;
  for await(const chunk of req){
    length+=chunk.length;
    if(length>MAX_INPUT)throw new Error('Score exceeds 64 MiB.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks,length);
}
module.exports={recognize,executable,readScore,MAX_INPUT,progressTracker};
