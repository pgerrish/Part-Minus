// The static page cannot request plan tokens. The personal Mac launcher serves
// this same page from loopback and owns the optional sign-in and AI requests.
const bridgeKey=location.hostname==='127.0.0.1'&&document.querySelector('meta[name="pm-local"]')?.content;
let trial=null,poll=null,suggestion=0,connecting=false;
const notesForUser={
 expired:'Sign-in timed out. Please try again.',identity:'The account could not be verified. Try signing in again.',
 denied:'Sign-in was canceled. Local filters are available.',permission:'Plan access was not granted. Continue with ChatGPT to authorize eligible usage.',
 signedout:'Signed out on this Mac.',localonly:'Signed out locally. Remote revocation was not confirmed. You can disconnect Part Minus in ChatGPT settings.',
 limit:'Your plan or app limit was reached. Review usage in ChatGPT settings.',incomplete:'The reply was interrupted. No settings changed.',
 format:'ChatGPT did not return a usable setting. Choose a measured pass count above.',models:'No available model was found for this account.',
 signin:'Your connection needs to be refreshed. Please sign in again.',report:'Test the passage again to get current measurements.',
 service:'Could not reach ChatGPT. Check your connection and try again. Local processing still works.',
 offline:'The Mac launcher is no longer connected. Reopen Start-Part-Minus.command to reconnect.',
 busy:'A request is already running. Please wait for it to finish.'
};
function notice(code=''){
  $('adviceStatus').textContent=code?notesForUser[code]||notesForUser.service:'';
  $('manage').hidden=!['limit','localonly'].includes(code);
  if(code==='signin')$('signIn').hidden=false;
}
async function callLocal(op,payload={}){
  if(!bridgeKey)throw Error('offline');
  let ans;
  try{
    ans=await fetch('/'+op,{method:'POST',headers:{'Content-Type':'application/json','X-Part-Minus':bridgeKey},
        body:JSON.stringify(payload),credentials:'omit',redirect:'error',cache:'no-store'});
  }catch{throw Error('offline')}
  const data=await ans.json();
  if(!ans.ok)throw Error(data.error);
  return data;
}
function resetTrials(){
  trial=null;suggestion=0;$('measurements').hidden=$('choice').hidden=$('testStatus').hidden=true;
  $('recommend').disabled=true;$('passRows').replaceChildren();
}
function comparisonRange(){
  const t=Math.min(cursor,Math.max(0,duration()-20));
  return [t,Math.min(duration(),t+20)];
}
function presentComparison(){
  const [a,b]=comparisonRange();
  if(trial&&Math.abs(a-trial.from)>.015)resetTrials();
  const instruction=trial?' Choose a pass number below to use it.':'';
  $('compareText').textContent=match?score.names[$('part').value]+' · '+time(a,true)+' – '+time(b,true)+' · '+$('strength').value+'% strength.'+instruction:'Add your audio and score to compare up to five passes on the same passage.';
  [...$('passRows').children].forEach((row,i)=>row.classList.toggle('activeRow',passes===i+1));
  $('testPasses').hidden=!match||!!trial;
  $('testPasses').disabled=!!busy;
}
async function openComparison(){
  if(busy)return;
  stop();presentComparison();
  $('tune').showModal();$('tune').scrollTop=0;
  if(bridgeKey){
    try{await sessionUI(await callLocal('status'))}catch(e){notice(e.message)}
  }
}
function startTrials(){
  if(!match||busy)return;
  stop();resetTrials();busy='compare';controls();$('testPasses').disabled=true;
  $('testStatus').hidden=false;$('testStatus').textContent='Checking this passage locally…';
  showProgress('Comparing five passes',0);
  worker.postMessage({action:'compare',part:Number($('part').value),strength:Number($('strength').value),offset:cursor});
}
function choosePass(n){
  if(!Number.isInteger(n)||n<1||n>5||busy)return;
  setPasses(n);$('tune').close();
  if(!saveURL)info('Selected '+n+' '+(n===1?'pass':'passes')+'. Preview or create the full MP3.');
}
function finishTrials(data){
  busy='';controls();
  $('testPasses').disabled=false;
  if(data.type==='failure'){
    $('testStatus').textContent=data.message;
    if(!$('tune').open)info(data.message);
    return;
  }
  trial=data;
  $('testStatus').hidden=true;
  $('passRows').replaceChildren();
  data.report.trials.forEach((row,i)=>{
    const tr=document.createElement('tr'),btn=document.createElement('button'),first=document.createElement('td');
    btn.textContent=i+1;btn.setAttribute('aria-label','Use '+(i+1)+' '+(i===0?'pass':'passes'));btn.onclick=()=>choosePass(i+1);
    first.append(btn);tr.append(first);
    row.forEach(v=>{const col=document.createElement('td');col.textContent=v===null?'–':v.toFixed(2);tr.append(col)});
    $('passRows').append(tr);
  });
  const [selected,others,shared]=data.report.counts;
  $('counts').textContent=data.report.players+' players · '+selected+' selected peaks · '+others+' other peaks · '+shared+' shared peaks';
  $('measurements').hidden=false;
  $('recommend').disabled=!$('model').value;
  presentComparison();
  if(!$('tune').open)info('Comparison ready. Open Compare passes to see the results.');
}
async function sessionUI(status){
  clearTimeout(poll);
  $('accountLabel').hidden=!status.accounts.length;
  $('profile').replaceChildren(...status.accounts.map(a=>new Option(a.label,a.id)),new Option('Add an account or workspace',''));
  $('profile').value=status.selected||'';
  $('profile').disabled=status.pending;
  $('signIn').hidden=status.allowed||status.pending;
  $('signIn').disabled=false;
  $('abandon').hidden=!status.pending;
  $('accountTools').hidden=!status.signed;
  $('accountState').textContent=status.allowed?'Using ChatGPT plan':'Plan access off';
  $('modelOptions').hidden=!status.allowed;
  notice(status.notice);
  if(status.pending){
    $('adviceStatus').textContent='Finish sign-in in the browser tab, then return here.';
    poll=setTimeout(async()=>{
      try{await sessionUI(await callLocal('status'))}
      catch(e){if(e.message==='busy')poll=setTimeout(refreshStatus,1250);else notice(e.message)}
    },1400);
    return;
  }
  if(status.welcome&&$('tune').open&&!$('welcome').open)$('welcome').showModal();
  if(status.allowed&&$('tune').open){
    const previous=$('model').value;
    $('recommend').disabled=true;
    const data=await callLocal('models');
    $('model').replaceChildren(...data.models.map(m=>new Option(m.name,m.slug)));
    if(data.models.some(m=>m.slug===previous))$('model').value=previous;
    $('recommend').disabled=!trial;
  }
}
async function refreshStatus(){
  try{await sessionUI(await callLocal('status'))}
  catch(e){if(e.message==='busy')poll=setTimeout(refreshStatus,1200);else notice(e.message)}
}
async function connect(op,body){
  if(connecting)return;
  connecting=true;clearTimeout(poll);
  $('signIn').disabled=$('profile').disabled=$('signOut').disabled=true;
  $('model').replaceChildren();$('recommend').disabled=true;
  $('choice').hidden=true;notice('');
  $('adviceStatus').textContent=op==='login'?'Opening ChatGPT in your browser…':'Updating the connection…';
  try{await sessionUI(await callLocal(op,body))}
  catch(e){notice(e.message);$('signIn').disabled=$('profile').disabled=false}
  finally{connecting=false;$('signOut').disabled=false}
}
async function advise(){
  if(!trial||!bridgeKey||!$('model').value||connecting)return;
  const selected=trial,goal=$('priority').value,model=$('model').value;
  connecting=true;
  $('recommend').disabled=$('profile').disabled=$('signOut').disabled=$('priority').disabled=$('model').disabled=true;
  $('choice').hidden=true;notice('');
  $('adviceStatus').textContent='Asking ChatGPT about these measurements…';
  try{
    const result=await callLocal('advise',{model,report:trial.report,goal});
    if(selected!==trial)return;
    suggestion=result.passes;
    $('adviceStatus').textContent='';$('choice').hidden=false;$('reason').textContent=result.reason;
    $('usePass').textContent='Use '+suggestion+' '+(suggestion===1?'pass':'passes');
    $('choice').scrollIntoView({block:'nearest'});
  }catch(e){notice(e.message)}
  finally{
    connecting=false;
    $('profile').disabled=$('signOut').disabled=$('priority').disabled=$('model').disabled=false;
    $('recommend').disabled=!trial;
  }
}
$('accountTools').hidden=true;
$('downloadBox').hidden=!!bridgeKey;
$('localBox').hidden=!bridgeKey;
if(location.protocol==='file:')$('macDownload').href='https://pgerrish.github.io/Part-Minus/Part-Minus-Mac.zip';
if(bridgeKey)$('offline').hidden=true;
$('compare').onclick=$('chat').onclick=openComparison;
$('tuneClose').onclick=()=>$('tune').close();
$('tune').onclose=()=>{clearTimeout(poll)};
$('testPasses').onclick=startTrials;
$('profile').onchange=()=>connect('choose',{id:$('profile').value||null});
$('signIn').onclick=()=>connect('login');
$('abandon').onclick=()=>connect('cancel');
$('signOut').onclick=()=>connect('signout');
$('gotIt').onclick=()=>$('welcome').close();
$('welcome').onclose=()=>callLocal('welcome').catch(e=>notice(e.message));
$('recommend').onclick=advise;
$('usePass').onclick=()=>choosePass(suggestion);
$('priority').onchange=$('model').onchange=()=>{$('choice').hidden=true};
