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
function progressTracker(onProgress=()=>{}){
  const finished=new Set();let total=null,page=null,step=null;
  return line=>{
    const count=line.match(/\b(\d+)\s+(?:sheets?|pages?)\b/i);
    // Only trust explicit book-wide count messages, not incidental log numbers.
    if(count&&(/\]\s*(?:[^|]*\|\s*)?\d+\s+sheets?\s+in\s/i.test(line)||/\b(?:book|loaded|loading|contains|created)\b/i.test(line))&&!/\b(?:invalid|selected|skipped|processed)\b/i.test(line)){
      const n=Number(count[1]);if(n>0&&n<=10000)total=n;
    }
    const end=line.match(/End of sheet step\s+([A-Z_]+)/i);
    const sheet=line.match(/\[[^\]\r\n]*#(\d+)\]/);
    if(sheet)page=Number(sheet[1]);
    if(end){step=end[1].toUpperCase();if(step==='PAGE'&&sheet)finished.add(Number(sheet[1]));}
    if(end||count)onProgress({page,step,completed:finished.size,total:total&&total>=finished.size?total:null});
  };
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
    try{
      await run(cmd,['-batch','-transcribe','-export','-output',output,'--',source],
        {signal,cwd:work,onLine:progressTracker(onProgress)});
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
    // Prefer compressed MusicXML when both formats are produced.
    const mxl=files.filter(f=>/\.mxl$/i.test(f)),choices=mxl.length?mxl:files;
    if(choices.length!==1)throw new Error(choices.length?'Audiveris exported multiple movements; saved in '+savedFolder+'. Import the desired MusicXML file separately.':'Audiveris did not export MusicXML.');
    const result=choices[0],stat=await fs.stat(result);
    if(!stat.size||stat.size>MAX_OUTPUT)throw new Error('MusicXML export is empty or too large.');
    const data=await fs.readFile(result),ext=path.extname(result).slice(1).toLowerCase();
    return {data,extension:ext,savedFolder};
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
