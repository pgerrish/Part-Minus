'use strict';
// Shared, dependency-free Audiveris CLI adapter. No network access.
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {spawn}=require('node:child_process');
// Stream logs rather than accumulating them in execFile's limited buffer.
// Recognition has no wall-clock deadline; cancellation still kills the process.
function run(cmd,args,{signal,cwd}){
  return new Promise((resolve,reject)=>{
    const child=spawn(cmd,args,{signal,cwd,windowsHide:true,stdio:['ignore','pipe','pipe']});
    let failure;
    child.on('error',error=>{failure=error});
    child.stdout.on('data',chunk=>process.stdout.write(chunk));
    child.stderr.on('data',chunk=>process.stderr.write(chunk));
    child.once('close',(code,reason)=>{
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
async function recognize(input,extension,{signal,bin}={}){
  extension=String(extension).toLowerCase();
  if(!['pdf','png','jpg','jpeg','tif','tiff'].includes(extension))throw new Error('Unsupported score format.');
  if(!Buffer.isBuffer(input)||!input.length||input.length>MAX_INPUT)throw new Error('Score must be between 1 byte and 64 MiB.');
  const cmd=bin||await executable();
  const work=await fs.mkdtemp(path.join(os.tmpdir(),'score-engine-'));
  try{
    const source=path.join(work,'score.'+extension),output=path.join(work,'out');
    await fs.mkdir(output);await fs.writeFile(source,input,{mode:0o600});
    try{
      await run(cmd,['-batch','-transcribe','-export','-output',output,'--',source],
        {signal,cwd:work});
    }catch(e){
      if(signal?.aborted)throw new Error('Recognition canceled.');
      throw new Error('Audiveris could not transcribe the score. Check that it opens on this Mac and that the score is readable.');
    }
    const files=await collect(output);
    // Prefer compressed MusicXML when both formats are produced.
    const mxl=files.filter(f=>/\.mxl$/i.test(f)),choices=mxl.length?mxl:files;
    if(choices.length!==1)throw new Error(choices.length?'Audiveris exported multiple movements; import their MusicXML files separately.':'Audiveris did not export MusicXML.');
    const result=choices[0],stat=await fs.stat(result);
    if(!stat.size||stat.size>MAX_OUTPUT)throw new Error('MusicXML export is empty or too large.');
    const data=await fs.readFile(result),ext=path.extname(result).slice(1).toLowerCase();
    return {data,extension:ext};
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
module.exports={recognize,executable,readScore,MAX_INPUT};
