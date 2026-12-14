const $=selector=>document.querySelector(selector);
const make=(tag,text,css)=>Object.assign(document.createElement(tag),{textContent:text,className:css??''});
let account, transactionBusy=false;
const provider=()=>window.phantom?.solana||window.solana;
const notice=(text,error=false)=>{
  const element=$('#notice');
  element.hidden=false;
  element.textContent=text;
  element.dataset.error=error;
};
async function api(path,method='GET',data,headers={}) {
  const res=await fetch('/api/'+path,{method,headers:data?{'content-type':'application/json',...headers}:headers,body:data?JSON.stringify(data):undefined});
  const result=await res.json();
  if(!res.ok) throw new Error(result.error);
  return result;
}
function show(view) {
  document.querySelectorAll('[data-panel]').forEach(panel=>panel.hidden=panel.dataset.panel!==view);
  document.querySelectorAll('[data-view]').forEach(item=>{
    const active=item.dataset.view===view;
    item.classList.toggle('active',active);
    item.setAttribute('aria-current',active?'page':'false');
  });
}
const views=new Set([...document.querySelectorAll('[data-view]')].map(button=>button.dataset.view));
function showCurrentView() {
  const current=location.hash.slice(1);
  show(views.has(current)?current:'workspace');
}
document.querySelectorAll('[data-view]').forEach(button=>button.addEventListener('click',()=>{
  history.replaceState(null,'','#'+button.dataset.view);
  showCurrentView();
}));
window.addEventListener('hashchange',showCurrentView);
showCurrentView();
function action(text,fn) {
  const button=make('button',text,'tiny');
  button.type='button';
  button.onclick=()=>fn().catch(e=>notice(e.message,true));
  return button;
}

let latestRuns=[];
let lastState='';
let pendingRefresh=false;
const counts={active:$('#active-count'),completed:$('#completed-count'),scheduled:$('#scheduled-count')};
function drawRuns() {
  const text=$('#run-search').value.trim().toLowerCase();
  const status=$('#run-status').value;
  const runs=latestRuns.filter(run=>(!status||run.status===status)&&(!text||run.goal.toLowerCase().includes(text)));
  $('#count').textContent=runs.length+' of '+latestRuns.length+' recent runs';
  $('#runs').replaceChildren(...(runs.length?runs.map(run=>{
    const row=make('article','','run-row');
    const name=make('div','','run-name');
    const title=action(run.goal,()=>openDetails(run.id));
    title.className='run-title';
    name.append(title,make('small',new Date(run.due).toLocaleString()));
    if(run.error)name.append(make('p',run.error));
    const controls=make('div','','run-actions');
    const statusText=make('span',run.status,'run-status');
    statusText.dataset.status=run.status;
    controls.append(statusText);
    if(run.filename) {
      const link=make('a','Download','tiny');
      link.href='/api/artifacts/'+run.id;
      link.setAttribute('aria-label','Download '+run.filename+' for '+run.goal);
      controls.append(link);
    }
    row.append(name,controls);
    return row;
  }):[make('p',latestRuns.length?'No runs match your filters.':'Your queued and finished workflows appear here.','empty')]));
}
$('#run-search').addEventListener('input',drawRuns);
$('#run-status').addEventListener('change',drawRuns);

async function openDetails(id) {
  const run=await api('runs/'+id);
  const panel=$('#detail-content');
  $('#detail-title').textContent=run.goal;
  panel.replaceChildren(make('p',run.kind+' · '+run.status+' · '+new Date(run.created).toLocaleString()));
  if(run.error)panel.append(make('p',run.error));
  if(run.tx_hash)panel.append(make('code',run.tx_hash,'break'));
  if(run.notes)panel.append(make('h3','Inputs'),make('pre',run.notes));
  panel.append(make('h3','Activity'));
  if(run.activity.length) {
    const list=make('ol','');
    for(const item of run.activity)list.append(make('li',new Date(item.logged).toLocaleTimeString()+' · '+item.stage));
    panel.append(list);
  }else panel.append(make('p','No activity recorded yet.'));
  const controls=make('div','','entry-footer');
  if(run.filename) {
    controls.append(action('Preview artifact',async()=>{
      const response=await fetch('/api/artifacts/'+id);
      if(!response.ok)throw new Error('The artifact could not be loaded.');
      let preview=panel.querySelector('[data-preview]');
      if(!preview) {
        preview=make('pre','');
        preview.dataset.preview='true';
        panel.append(preview);
      }
      preview.textContent=await response.text();
    }));
  }
  if(run.kind!=='payment'&&['completed','failed','cancelled'].includes(run.status)) {
    controls.append(action('Queue again',async()=>{
      await api('runs/'+id+'/retry','POST');
      $('#run-dialog').close();
      await refresh();
      notice('A new run was queued with the same inputs.');
    }));
  }
  if(!run.tx_hash&&['queued','running'].includes(run.status)) {
    controls.append(action('Cancel run',async()=>{await api('runs/'+id,'DELETE');$('#run-dialog').close();await refresh();}));
  }
  panel.append(controls);
  if(!$('#run-dialog').open)$('#run-dialog').showModal();
}

async function refresh() {
  if(pendingRefresh)return;
  pendingRefresh=true;
  try {
    const state=await api('state');
    const next=JSON.stringify(state);
    if(lastState===next)return;
    lastState=next;
    const {runs,memory,schedules,files}=state;
    latestRuns=runs;
    counts.active.textContent=runs.filter(run=>run.status==='queued'||run.status==='running').length;
    counts.completed.textContent=runs.filter(run=>run.status==='completed').length;
    counts.scheduled.textContent=schedules.length;
    drawRuns();
    $('#notes').replaceChildren(...(memory.length?memory.map(item=>{
      const row=make('article','','entry');
      row.append(make('p',item.note),action('Remove',async()=>{await api('memory/'+item.id,'DELETE');await refresh();}));
      return row;
    }):[make('p','No instructions saved yet.','empty')]));
    $('#files').replaceChildren(...(files.length?files.map(file=>{
      const row=make('article','','entry');
      const link=make('a',file.name);
      link.href='/api/files/'+file.name;
      const controls=make('div','','entry-footer');
      controls.append(action('Edit',async()=>{
        const response=await fetch(link.href);
        if(!response.ok)throw new Error('The file could not be loaded.');
        const form=$('#file');
        form.elements.name.value=file.name;
        form.elements.content.value=await response.text();
        form.elements.content.focus();
      }),action('Delete',async()=>{
        if(!confirm('Delete '+file.name+'?'))return;
        await api('files/'+file.name,'DELETE');
        await refresh();
      }));
      row.append(link,controls);
      return row;
    }):[make('p','No files saved yet.','empty')]));
    $('#schedules').replaceChildren(...(schedules.length?schedules.map(item=>{
      const row=make('article','','entry');
      row.append(make('strong',item.goal),make('small','Next run '+new Date(item.next).toLocaleString()),
        action('Stop recurrence',async()=>{await api('schedules/'+item.id,'DELETE');await refresh();}));
      return row;
    }):[make('p','No recurring services.','empty')]));
  } finally {pendingRefresh=false;}
}

async function refreshRuntime() {
  const state=await api('runtime');
  const online=state.worker&&Date.now()-state.worker.updated<15000;
  $('#worker-state').textContent=online?'Worker active':'Worker offline';
  $('#worker-state').classList.toggle('offline',!online);
  $('#runtime').replaceChildren(...[
    online?'Background worker is processing the queue.':'Start the worker to process queued runs.',
    online?(state.worker.model?'Model endpoint configured':'Live model endpoint required for agent teams'):'Model status unavailable',
    online?state.worker.webOrigins+' approved web origins':'Web source status unavailable',
    'SOL transfers require wallet approval',
    state.protected?'Workspace access token enabled':'Local workspace access',
    state.database==='postgres'?'PostgreSQL database':'SQLite database'
  ].map(text=>make('p',text,'entry')));
  const labels={telegram:'Telegram',discord:'Discord',slack:'Slack'};
  $('#connectors').replaceChildren(...state.connectors.map(connector=>{
    const row=make('article','','entry');
    row.append(make('strong',labels[connector.service]),make('code','/hooks/'+connector.service),
      make('small',(connector.configured?'Credentials configured':'Configuration required')+' · '+connector.accepted+' accepted'));
    if(connector.latest)row.append(make('small','Last accepted '+new Date(connector.latest).toLocaleString()));
    row.append(action('Copy webhook URL',async()=>{
      await navigator.clipboard.writeText(location.origin+'/hooks/'+connector.service);
      notice(labels[connector.service]+' webhook URL copied.');
    }));
    return row;
  }));
}
function submit(id,handler) {
  $('#'+id).addEventListener('submit',async event=>{
    event.preventDefault();
    const button=event.submitter;
    if(button)button.disabled=true;
    try {await handler(Object.fromEntries(new FormData(event.currentTarget)));}
    catch(error){notice(error.message,true);}
    finally{if(button)button.disabled=false;}
  });
}
const examples={
  brief:['Write a product launch brief','Audience: product leads\nGoal: invite the first 50 teams\nChannel: email'],
  checklist:['Plan a release checklist','Review the landing page\nTest the signup flow\nSchedule the launch email'],
  page:['Build an event page','MOTIVE community meetup\nFriday, 4 pm\nBring a project to share.']
};
const example=new URLSearchParams(location.search).get('example');
if(Object.hasOwn(examples,example)){
  const fields=$('#create').elements;
  fields.kind.value=example;
  [fields.goal.value,fields.notes.value]=examples[example];
}

submit('create',async data=>{
  if(data.due)data.due=new Date(data.due).toISOString();
  await api('runs','POST',data);
  $('#create').reset();
  notice('Workflow queued.');
  await refresh();
});
submit('remember',async data=>{
  await api('memory','POST',data);
  $('#remember').reset();
  notice('Instruction saved.');
  await refresh();
});
submit('file',async data=>{
  await api('files','POST',data);
  $('#file').reset();
  notice('Workspace file saved.');
  await refresh();
});
refresh().catch(e=>notice(e.message,true));
refreshRuntime().catch(()=>{});
setInterval(()=>refreshRuntime().catch(()=>{}),5000);
setInterval(()=>refresh().catch(()=>{}),2000);

import {mainnet,sol,lamports} from './solana.mjs';
const sdk=window.solanaWeb3;
let rpc,wallet;
const sendButton=$('#send button');
function resetWallet(){
  account=undefined;
  sendButton.disabled=true;
  $('#connect').textContent=$('#wallet-action').textContent='Connect wallet';
  $('#wallet-status').textContent='Connect Phantom to see your SOL balance.';
}
async function balance(actor){
  const value=await rpc.getBalance(actor);
  if(account===actor)$('#wallet-status').textContent=sol(value)+' · '+actor;
}
async function connect(){
  const current=provider();
  if(!current?.signTransaction)throw Error('Open MOTIVE in Phantom or install its browser extension.');
  if(wallet!==current){
    wallet=current;
    wallet.on?.('accountChanged',resetWallet);
    wallet.on?.('disconnect',resetWallet);
  }
  resetWallet();
  const {publicRpc}=await api('chain');
  rpc=new sdk.Connection(publicRpc,'confirmed');
  await mainnet(rpc);
  const {publicKey}=await wallet.connect();
  const actor=new sdk.PublicKey(publicKey.toString());
  account=actor;
  await balance(actor);
  if(account!==actor)return;
  $('#connect').textContent=String(actor).slice(0,5)+'…'+String(actor).slice(-4);
  $('#wallet-action').textContent='Disconnect wallet';
  sendButton.disabled=false;
}
$('#connect').onclick=()=>{
  history.replaceState(null,'','#wallet');
  showCurrentView();
  if(!transactionBusy)(account?balance(account):connect()).catch(e=>notice(e.message,true));
};
$('#wallet-action').onclick=async()=>{
  if(transactionBusy)return;
  if(!account)return $('#connect').click();
  resetWallet();
  try{await wallet.disconnect();}catch(e){notice(e.message,true);}
};

submit('send',async data=>{
  if(transactionBusy||!account)throw Error('Connect your wallet first.');
  const actor=account;
  const recipient=data.recipient.trim();
  const toPubkey=new sdk.PublicKey(recipient);
  if(toPubkey.toBase58()!==recipient||!sdk.PublicKey.isOnCurve(toPubkey.toBytes())||toPubkey.equals(sdk.PublicKey.default))
    throw Error('Enter a valid Solana wallet address.');
  const amount=lamports(data.amount);
  const receipt=$('#receipt');
  transactionBusy=true;
  let submitted=false;
  try{
    await mainnet(rpc);
    const latest=await rpc.getLatestBlockhash();
    const tx=new sdk.Transaction({feePayer:actor,...latest}).add(
      sdk.SystemProgram.transfer({fromPubkey:actor,toPubkey,lamports:amount}));
    const message=tx.compileMessage();
    const {value:fee}=await rpc.getFeeForMessage(message);
    if(fee===null)throw Error('Unable to estimate the network fee. Try again.');
    if(BigInt(await rpc.getBalance(actor))<amount+BigInt(fee))throw Error('Insufficient SOL for the transfer and network fee.');
    if(account!==actor||wallet.publicKey?.toString()!==String(actor))throw Error('Wallet changed. Reconnect and review again.');
    if(!confirm('Solana Mainnet\nFrom '+actor+'\nTo '+recipient+'\nSend '+sol(amount)+'\nNetwork fee '+sol(fee)+'\nContinue to your wallet?'))return;
    const expected=tx.serializeMessage();
    const signed=await wallet.signTransaction(tx);
    if(account!==actor||!expected.equals(signed.serializeMessage()))throw Error('Wallet or transfer changed. Nothing sent.');
    const raw=signed.serialize();
    submitted=true;
    receipt.textContent='Submitting transfer…';
    const signature=await rpc.sendRawTransaction(raw);
    const link=make('a','View on Solana Explorer');
    link.href='https://explorer.solana.com/tx/'+encodeURIComponent(signature);
    link.target='_blank';
    link.rel='noopener noreferrer';
    receipt.replaceChildren('Awaiting confirmation. ',link);
    for(let i=0;i<60;i++){
      const {value}=await rpc.getSignatureStatus(signature,{searchTransactionHistory:true});
      if(value?.err){receipt.replaceChildren('Transfer failed. ',link);return;}
      if(['confirmed','finalized'].includes(value?.confirmationStatus)){
        receipt.replaceChildren('Confirmed · '+sol(amount)+' to '+recipient+' · ',link);
        $('#send').reset();
        balance(actor).catch(()=>{});
        return;
      }
      await new Promise(resolve=>setTimeout(resolve,1500));
    }
    throw Error('Confirmation pending.');
  }catch(e){
    if(!submitted)throw e;
    receipt.prepend('Check wallet activity before retrying. ');
    throw Error('Transfer status uncertain. Check wallet activity before retrying.');
  }finally{transactionBusy=false;}
});
