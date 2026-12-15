'use strict';
// Single-user local runtime. Never bind to a LAN interface or expose it online.
const http=require('node:http'),crypto=require('node:crypto'),{execFile}=require('node:child_process');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {Connection}=require('./session.cjs');
const {recognize,readScore}=require('./score-engine.cjs');
const home=path.join(os.homedir(),'Library','Application Support','Part Minus');
const nonce=()=>crypto.randomBytes(32).toString('base64url');
function open(url){execFile('/usr/bin/open',[url],e=>{if(e)console.error('Could not open the default browser.')})}
function createApp({directory=home,page=fs.existsSync(path.join(__dirname,'Part-Minus.html'))?path.join(__dirname,'Part-Minus.html'):path.join(__dirname,'../docs/Part-Minus.html'),launch=open,request,port=18371}={}){
  const csrf=nonce(),route='/studio/'+nonce();
  let origin,session,working=false,recognizing=false,scoreProgress=null;
  const server=http.createServer(async (req,res)=>{
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Content-Security-Policy',"default-src 'none'; frame-ancestors 'none'; connect-src 'self'; script-src 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; worker-src blob:; img-src data:; font-src data:; base-uri 'none'; form-action 'none'");
    const answer=(status,data,type='application/json')=>{
      res.writeHead(status,{'Content-Type':type+'; charset=utf-8'});res.end(type==='application/json'?JSON.stringify(data):data);
    };
    const deny=()=>answer(403,{error:'forbidden'});
    if(!session||'http://'+req.headers.host!==origin)return deny();
    if(req.method==='GET'&&req.url===route){
      const pageText=fs.readFileSync(page,'utf8');
      return answer(200,pageText.replace('<head>','<head><meta name="pm-local" content="'+csrf+'">'),'text/html');
    }
    if(req.method==='GET'&&req.url.startsWith('/auth/callback?')){
      if(working)return answer(409,'Part Minus is busy. Return to the app and retry sign-in.','text/plain');
      working=true;let message;
      try{
        await session.finish(new URL(req.url,origin).searchParams);
        message=session.status().allowed?'Connected. Return to Part Minus to review your measurements.':'Signed in without plan access. You can still use the local filters.';
      }catch(e){
        if(e.safeCode!=='state')session.notice=e.safeCode||'service';
        message='Sign-in did not complete. Return to Part Minus to try again.';
      }finally{working=false}
      return answer(200,'<!doctype html><title>Part Minus</title><meta name="viewport" content="width=device-width"><style>body{font:18px/1.5 system-ui;color:#15224d;margin:10vh auto;max-width:34em;padding:1em}</style><h1>Part Minus</h1><p>'+message+'</p><p>You may close this tab.</p><script>history.replaceState(null,"","/finished")</script>','text/html');
    }
    if(req.method==='GET'&&req.url==='/score-engine/progress'){
      if(req.headers['x-part-minus']!==csrf)return deny();
      return answer(200,{progress:scoreProgress});
    }
    if(req.method==='POST'&&req.url==='/score-engine/recognize'){
      if(req.headers.origin!==origin||req.headers['x-part-minus']!==csrf||req.headers['content-type']!=='application/octet-stream')return deny();
      if(recognizing)return answer(409,{error:'Audiveris is already reading a score.'});
      recognizing=true;scoreProgress={page:null,step:null,completed:0,total:null};
      const controller=new AbortController();
      const closed=()=>{if(!res.writableEnded)controller.abort()};
      res.on('close',closed);
      try{
        const input=await readScore(req);
        const result=await recognize(input,req.headers['x-score-extension'],{signal:controller.signal,originalName:decodeURIComponent(req.headers['x-score-name']||'score'),onProgress:p=>{scoreProgress=p}});
        if(!res.destroyed){
          res.writeHead(200,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
          res.end(JSON.stringify({savedFolder:result.savedFolder,exports:result.exports.map(f=>({name:f.name,extension:f.extension,base64:f.data.toString('base64')}))}));
        }
      }catch(e){if(!res.destroyed)answer(400,{error:e.message||'Score recognition failed.'})}
      finally{recognizing=false;res.off('close',closed)}
      return;
    }
    if(req.method!=='POST'||req.headers.origin!==origin||req.headers['x-part-minus']!==csrf||req.headers['content-type']!=='application/json')return deny();
    const op=req.url;
    if(!['/status','/choose','/login','/signout','/models','/advise','/welcome','/cancel'].includes(op))return deny();
    if(working)return answer(409,{error:'busy'});
    working=true;
    try{
      let raw='';
      req.setEncoding('utf8');
      for await(const chunk of req){raw+=chunk;if(raw.length>4096)return deny()}
      const input=JSON.parse(raw);
      if(op==='/choose')session.select(input.id);
      if(op==='/login')launch(await session.begin());
      if(op==='/cancel'){session.pending=null;session.notice=''}
      if(op==='/welcome'&&session.active){session.active.welcomed=true;session.save()}
      if(op==='/signout')await session.logout();
      if(op==='/models')return answer(200,await session.models());
      if(op==='/advise')return answer(200,await session.advise(input));
      return answer(200,session.status());
    }catch(e){return answer(400,{error:e.safeCode||'service'})}
    finally{working=false}
  });
  server.requestTimeout=15000;
  return new Promise((resolve,reject)=>{
    server.once('error',reject);
    server.listen(port,'127.0.0.1',()=>{
      try{
        origin='http://127.0.0.1:'+server.address().port;
        session=new Connection({directory,origin,request});
        resolve({server,url:origin+route,origin});
      }catch(e){server.close();reject(e)}
    });
  });
}
if(require.main===module)createApp().then(({url})=>{
  console.log('Part Minus is running locally. Keep this window open. Press Control-C to quit.');
  open(url);
}).catch(e=>{
  console.error(e.code==='EADDRINUSE'?'Part Minus is already running or port 18371 is occupied. Close the previous session before starting a new one.':'Could not start. Check access to your Application Support folder.');
  process.exitCode=1;
});
module.exports={createApp};
