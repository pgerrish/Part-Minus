'use strict';
// Offline contract test. All external calls and the system browser are stubbed.
// HTTP requests are confined to this test's random loopback port.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {createApp}=require('../mac/start.cjs');
const {collect,boundedReport,verifyIdentity}=require('../mac/session.cjs');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'part-minus-'));
const iss='https://auth.openai.com';
const {privateKey,publicKey}=crypto.generateKeyPairSync('rsa',{modulusLength:2048});
const jwk={...publicKey.export({format:'jwk'}),kid:'unit',alg:'RS256'};
const json=x=>new Response(JSON.stringify(x));
let auth,modelInput,revoked=false,refresh=0,requests=0;
const enc=v=>Buffer.from(JSON.stringify(v)).toString('base64url');
function idToken(nonce){
 const parts=enc({kid:'unit',alg:'RS256'})+'.'+enc({nonce,iss,aud:'oaiapp_example',email:'musician@example.invalid',sub:'demo',exp:Math.floor(Date.now()/1000)+600});
 return parts+'.'+crypto.sign('RSA-SHA256',Buffer.from(parts),privateKey).toString('base64url');
}
async function remote(url,{body,headers}){
 if(url.endsWith('openid-configuration'))return json({issuer:iss,authorization_endpoint:iss+'/api/accounts/authorize',token_endpoint:iss+'/api/accounts/oauth/token',jwks_uri:iss+'/.well-known/jwks.json',revocation_endpoint:iss+'/revoke'});
 if(url.endsWith('jwks.json'))return json({keys:[jwk]});
 if(url.endsWith('/oauth/token')){
  assert.equal(body.get('client_id'),'oaiapp_example');
  if(body.get('grant_type')==='refresh_token'){
   refresh++;return json({access_token:'renewed-fixture',refresh_token:'second-fixture',expires_in:1200});
  }
  assert.equal(crypto.createHash('sha256').update(body.get('code_verifier')).digest('base64url'),auth.get('code_challenge'));
  assert.equal(body.get('redirect_uri'),auth.get('redirect_uri'));
  return json({id_token:idToken(auth.get('nonce')),scope:auth.get('scope'),access_token:'local-fixture',refresh_token:'first-fixture',expires_in:20});
 }
 if(url.endsWith('/revoke')){assert.equal(body.get('token'),'second-fixture');revoked=true;return new Response('')}
 assert.equal(headers.Authorization,'Bearer renewed-fixture');
 if(url.endsWith('/models'))return json({models:[{visibility:'list',slug:'test',display_name:'Example model'},{visibility:'hidden',slug:'secret'}]});
 if(url.endsWith('/responses')){
   requests++;modelInput=JSON.parse(body);
   const answers=[{type:'response.output_text.delta',delta:JSON.stringify({passes:3,reason:'The measured change flattens after three passes.'})},{type:'response.completed'}];
   return new Response(answers.map(o=>'data: '+JSON.stringify(o)+'\r\n\r\n').join(''));
 }
 throw Error('Unexpected network call');
}
const example={players:3,strength:94,counts:[320,1416,150],trials:[[13,.03,5],[17,.07,6],[18,.1,7],[18.1,.11,8],[18.25,.13,9]]};
(async()=>{
 const {server,url,origin}=await createApp({port:0,directory:dir,page:path.join(__dirname,'../docs/Part-Minus.html'),request:remote,launch:u=>{auth=new URL(u).searchParams}});
 try{
  const html=await(await fetch(url)).text();
  const csrf=html.match(/name="pm-local" content="([^"]+)"/)[1];assert(csrf);
  const post=async(op,p={},base=origin)=>{
   const r=await fetch(origin+'/'+op,{method:'POST',headers:{Origin:base,'Content-Type':'application/json','X-Part-Minus':csrf},body:JSON.stringify(p)});
   const txt=await r.text();assert(!txt.includes('Bearer ')&&!txt.includes('access_token')&&!txt.includes('refresh_token')&&!txt.includes('identity_token'));
   return JSON.parse(txt);
  };
  assert.equal((await post('status')).signed,false);
  assert.equal((await post('login',{},'http://example.invalid')).error,'forbidden');
  assert((await post('login')).pending);
  assert.equal(auth.get('client_id'),'dynamic_agent_client');
  const host=auth.get('ext_agent_host_id');assert.match(host,/^urn:uuid:/);
  assert.throws(()=>verifyIdentity(idToken('different'),[jwk],'oaiapp_example','expected'));
  const callback=auth.get('redirect_uri');
  await fetch(callback+'?code=test&state=unmatched&client_id=oaiapp_example');
  assert.equal((await post('status')).signed,false);
  await fetch(callback+'?code=test&state='+auth.get('state')+'&client_id=oaiapp_example');
  const s=await post('status');assert(s.allowed&&s.signed&&s.welcome);
  assert.equal(fs.statSync(path.join(dir,'accounts.json')).mode&0o777,0o600);
  assert.equal((await post('welcome')).welcome,false);
  assert.equal((await post('models')).models.length,1);
  assert.equal(requests,0);assert.equal(refresh,1);
  const r=await post('advise',{report:{...example,file:'irrelevant audio name',notes:'test'},goal:'balance',model:'test'});
  assert.equal(r.passes,3);assert.equal(requests,1);
  assert.equal(modelInput.store,false);assert(modelInput.stream);
  assert.deepEqual(JSON.parse(modelInput.input[0].content),{goal:'balance',...example});
  assert.throws(()=>boundedReport({...example,trials:[]}));
  await assert.rejects(collect(new Response('data: {"type":"response.incomplete"}\n')));
  await assert.rejects(collect(new Response('data: {"type":"response.failed","response":{"error":{"code":"subscription_sharing_usage_limit_exceeded"}}}\n')),/limit/);
  assert.equal((await post('signout')).signed,false);assert(revoked);
  assert(!fs.readFileSync(path.join(dir,'accounts.json'),'utf8').includes('renewed-fixture'));
  await post('login');assert.equal(auth.get('client_id'),'oaiapp_example');assert.equal(auth.get('ext_agent_host_id'),host);
  console.log('Simulated integration passed. Checked sign-in, identity validation, refresh, profile persistence, permission, numeric report only, response parsing, errors and sign-out.');
 }finally{server.close();fs.rmSync(dir,{recursive:true,force:true})}
})().catch(e=>{console.error(e);process.exitCode=1});
