// Personal, loopback-only Sign in with ChatGPT integration.
// https://developers.openai.com/siwc/token-sharing-open-source
// No tokens are exposed to the web page. No audio or arbitrary user prompts
// are accepted by this module. The only inference input is a bounded matrix.
'use strict';
const crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path');
const {setTimeout:delay}=require('node:timers/promises');
const ISS='https://auth.openai.com',API='https://api.openai.com/v1';
const scope='openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
const grant='chatgpt.tokens.use.direct';
const random=()=>crypto.randomBytes(32).toString('base64url');
const err=code=>{const e=new Error(code);e.safeCode=code;throw e};
const valid=(cond,code='identity')=>{if(!cond)err(code)};
const now=()=>Math.floor(Date.now()/1000);
function verifyIdentity(jwt,keys,audience,nonce){
  const parts=jwt.split('.');
  valid(parts.length===3);
  const header=JSON.parse(Buffer.from(parts[0],'base64url'));
  const key=keys.find(k=>k.kid===header.kid&&k.kty==='RSA'&&(!k.use||k.use==='sig')&&(!k.alg||k.alg==='RS256'));
  valid(typeof header.kid==='string'&&header.alg==='RS256'&&key);
  const pk=crypto.createPublicKey({key,format:'jwk'});
  valid(crypto.verify('RSA-SHA256',Buffer.from(parts[0]+'.'+parts[1]),pk,Buffer.from(parts[2],'base64url')));
  const p=JSON.parse(Buffer.from(parts[1],'base64url'));
  const aud=Array.isArray(p.aud)?p.aud:[p.aud];
  valid(p.iss===ISS&&aud.includes(audience)&&(!p.azp||p.azp===audience)&&(aud.length<=1||p.azp===audience));
  valid(typeof p.sub==='string'&&p.sub.length>0&&p.nonce===nonce&&typeof p.exp==='number'&&p.exp>now());
  valid(!(p.nbf>now()+30)&&!(p.iat>now()+60));
  return p;
}
function boundedReport(input){
  const {players,strength,counts,trials}=input;
  const integer=(v,min,max)=>Number.isInteger(v)&&v>=min&&v<=max;
  valid(integer(players,2,8)&&integer(strength,10,100),'report');
  valid(Array.isArray(counts)&&counts.length===3&&counts.every(n=>integer(n,0,250000))&&counts[0]>=12&&counts[1]>=12,'report');
  valid(Array.isArray(trials)&&trials.length===5,'report');
  const rows=trials.map(row=>{
    valid(Array.isArray(row)&&row.length===3,'report');
    return row.map((v,j)=>{
      if(j===2&&v===null)return null;
      valid(Number.isFinite(v)&&v>=-15&&v<=90,'report');
      return Math.round(v*100)/100;
    });
  });
  return {players,strength,counts,trials:rows};
}
function apiFailure(code,status){
  if(status===429||['subscription_sharing_usage_limit_exceeded','subscription_sharing_usage_unavailable','rate_limit_exceeded'].includes(code))err('limit');
  if(status===401||status===403||code==='invalid_grant')err('signin');
  err('service');
}
async function collect(response){
  const decode=new TextDecoder();let carry='',text='',completed=false;
  const line=raw=>{
    if(!raw.startsWith('data:'))return;
    const data=raw.slice(5).trim();
    if(!data||data==='[DONE]')return;
    const x=JSON.parse(data);
    if(x.type==='response.output_text.delta')text+=x.delta;
    if(x.type==='response.completed'){
      valid(!x.response?.status||x.response.status==='completed','incomplete');
      completed=true;
      if(!text)text=(x.response?.output||[]).flatMap(v=>v.content||[]).filter(v=>v.type==='output_text').map(v=>v.text).join('');
    }
    if(['response.failed','error','response.incomplete'].includes(x.type))
      apiFailure(x.response?.error?.code||x.error?.code||x.code,400);
    valid(text.length<=12000,'format');
  };
  for await(const chunk of response.body){
    carry+=decode.decode(chunk,{stream:true});
    const lines=carry.split(/\r?\n/);carry=lines.pop();
    for(const raw of lines)line(raw);
    if(completed)break;
    valid(carry.length<1048576,'format');
  }
  if(!completed)line(carry+decode.decode());
  valid(completed,'incomplete');
  let reply;
  try{reply=JSON.parse(text.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''))}catch{err('format')}
  valid(Number.isInteger(reply.passes)&&reply.passes>=1&&reply.passes<=5&&typeof reply.reason==='string'&&reply.reason.trim().length>0,'format');
  return {passes:reply.passes,reason:reply.reason.trim().slice(0,420)};
}
class Connection {
  constructor({directory,origin,request=fetch}){
    this.origin=origin;this.request=request;this.pending=null;this.notice='';this.catalog=[];this.activeJob=null;
    fs.mkdirSync(directory,{recursive:true,mode:0o700});
    valid(fs.lstatSync(directory).isDirectory(),'storage');
    fs.chmodSync(directory,0o700);
    this.file=path.join(directory,'accounts.json');
    if(fs.existsSync(this.file)){
      valid(fs.lstatSync(this.file).isFile(),'storage');
      fs.chmodSync(this.file,0o600);
      this.db=JSON.parse(fs.readFileSync(this.file,'utf8'));
    }else{
      this.db={host:'urn:uuid:'+crypto.randomUUID(),profiles:[],active:null};
      this.save();
    }
  }
  save(){
    const tmp=this.file+'.'+random();
    fs.writeFileSync(tmp,JSON.stringify(this.db),{mode:0o600,flag:'wx'});
    fs.renameSync(tmp,this.file);
  }
  get active(){return this.db.profiles.find(a=>a.id===this.db.active)}
  status(){
    if(this.pending?.expires<=now()){this.pending=null;this.notice='expired'}
    const user=this.active;
    return {accounts:this.db.profiles.map(({id,label})=>({id,label})),selected:this.db.active,
      signed:!!user?.access,allowed:!!user?.access&&user.scopes.includes(grant),
      welcome:!!user?.access&&user.scopes.includes(grant)&&!user.welcomed,
      pending:!!this.pending,notice:this.notice};
  }
  select(id){
    valid(id===null||this.db.profiles.some(x=>x.id===id),'signin');
    this.pending=null;this.db.active=id;this.notice='';this.catalog=[];this.save();return this.status();
  }
  async net(url,params={}){
    const r=await this.request(url,{...params,signal:AbortSignal.timeout(params.method==='POST'&&url===API+'/responses'?90000:18000),redirect:'error'});
    if(!r.ok){const failure=await r.json().catch(()=>({}));apiFailure(failure.error?.code||failure.error,r.status)}
    return r;
  }
  async discover(){
    if(this.config)return this.config;
    const doc=await (await this.net(ISS+'/.well-known/openid-configuration')).json();
    valid(doc.issuer===ISS&&doc.authorization_endpoint===ISS+'/api/accounts/authorize'&&doc.token_endpoint===ISS+'/api/accounts/oauth/token'&&doc.jwks_uri===ISS+'/.well-known/jwks.json','service');
    this.config=doc;return doc;
  }
  async begin(){
    const config=await this.discover(),profile=this.active;
    const p={state:random(),nonce:random(),verifier:random(),expires:now()+300,uri:this.origin+'/auth/callback',id:profile?.id};
    const opts={client_id:profile?.client||'dynamic_agent_client',response_type:'code',resource:API,
      scope,ext_agent_host_id:this.db.host,state:p.state,nonce:p.nonce,redirect_uri:p.uri,
      code_challenge:crypto.createHash('sha256').update(p.verifier).digest('base64url'),code_challenge_method:'S256'};
    if(!profile)opts.agent_name_hint='Part Minus';
    if(profile?.email)opts.login_hint=profile.email;
    this.pending=p;this.notice='';
    return config.authorization_endpoint+'?'+new URLSearchParams(opts);
  }
  async exchange(params){
    const config=await this.discover();
    return (await this.net(config.token_endpoint,{method:'POST',body:new URLSearchParams({...params,resource:API})})).json();
  }
  async finish(params){
    const p=this.pending;
    valid(p&&p.expires>now()&&params.getAll('state').length===1&&params.get('state')===p.state,'state');
    this.pending=null;
    if(params.has('error'))err('denied');
    const old=this.db.profiles.find(a=>a.id===p.id),client=params.get('client_id')||old?.client;
    valid(params.getAll('code').length===1&&params.get('code')&&params.getAll('client_id').length<=1&&
      client&&/^[a-zA-Z0-9_-]{5,200}$/.test(client)&&client!=='dynamic_agent_client'&&(!old||old.client===client),'identity');
    const data=await this.exchange({grant_type:'authorization_code',client_id:client,code:params.get('code'),code_verifier:p.verifier,redirect_uri:p.uri});
    const jwk=await (await this.net(this.config.jwks_uri)).json();
    const claims=verifyIdentity(data.id_token,jwk.keys,client,p.nonce);
    const saved=old||this.db.profiles.find(a=>a.client===client);
    valid(!saved||saved.subject===claims.sub);
    const email=typeof claims.email==='string'?claims.email:'';
    const record=saved||{id:random(),label:'Account '+(this.db.profiles.length+1)+(email?' · '+email:''),subject:claims.sub,client,email};
    this.update(record,data,false);
    if(!saved)this.db.profiles.push(record);
    this.db.active=record.id;this.catalog=[];this.notice=record.scopes.includes(grant)?'':'permission';this.save();
  }
  update(user,grantData,renew){
    const {access_token,refresh_token,id_token,expires_in,scope}=grantData;
    valid(!renew||typeof access_token==='string','signin');
    const scopes=typeof scope==='string'?scope.split(/\s+/):renew?user.scopes:[];
    const expires=now()+Math.max(1,Number(expires_in)||1800);
    Object.assign(user,{access:access_token||null,refresh:refresh_token||(renew?user.refresh:null),identity:id_token||(renew?user.identity:null),expires,scopes});
  }
  async headers(){
    const p=this.active;valid(p?.access&&p.scopes.includes(grant),'permission');
    if(p.expires<=now()+90){
      valid(p.refresh,'signin');
      const next=await this.exchange({grant_type:'refresh_token',client_id:p.client,refresh_token:p.refresh});
      this.update(p,next,true);this.save();valid(p.scopes.includes(grant),'permission');
    }
    return {Authorization:'Bearer '+p.access};
  }
  async models(){
    const r=await this.net(API+'/models',{headers:await this.headers()});
    const list=(await r.json()).models;
    valid(Array.isArray(list),'models');
    this.catalog=list.filter(m=>m.visibility==='list'&&typeof m.slug==='string').map(m=>({slug:m.slug,name:m.display_name||m.slug}));
    valid(this.catalog.length,'models');
    return {models:this.catalog};
  }
  async advise({model,report,goal}){
    const clean=boundedReport(report);
    valid(this.catalog.some(m=>m.slug===model),'models');
    valid(['balance','reduce','preserve'].includes(goal),'report');
    const instructions='Choose one of the five measured filter passes for a chamber music practice track. The input is only a numeric report. Never claim to hear the music or measure isolated stems. Rows in trials correspond to pass counts 1 to 5. Each row gives positive energy reduction in dB at target-only, other-player-only, and shared spectral peaks, respectively. Larger is better only for the first column. Shared loss is ambiguous and should be treated cautiously. Counts give the number of peaks used per column. Missing values have no evidence. Consider diminishing returns and sample size. Goal balance favors the knee of the tradeoff. Goal reduce favors stronger suppression unless it harms other players. Goal preserve favors limiting loss of other instruments even at the expense of residual sound. Return only a JSON object with integer passes from 1 to 5 and reason, a brief plain-English sentence explaining the tradeoff with numbers.';
    const body={model,store:false,stream:true,instructions,input:[{role:'user',content:JSON.stringify({goal,...clean})}]};
    const r=await this.net(API+'/responses',{method:'POST',headers:{...await this.headers(),'Content-Type':'application/json'},body:JSON.stringify(body)});
    return collect(r);
  }
  async logout(){
    const p=this.active;
    this.pending=null;this.catalog=[];let remote=!p?.refresh;
    if(p?.refresh){
      for(let i=0;i<2&&!remote;i++){
        try{
          const url=new URL((await this.discover()).revocation_endpoint);
          valid(url.origin===ISS,'service');
          const res=await this.net(url.href,{method:'POST',body:new URLSearchParams({token:p.refresh,token_type_hint:'refresh_token',client_id:p.client})});remote=res.status===200;
        }catch{if(i===0)await delay(500)}
      }
    }
    if(p)for(const k of ['refresh','access','identity','expires','scopes'])delete p[k];
    this.notice=remote?'signedout':'localonly';this.save();return this.status();
  }
}
module.exports={Connection,verifyIdentity,boundedReport,collect};
