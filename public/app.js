const $=selector=>document.querySelector(selector);
const make=(tag,text,css)=>Object.assign(document.createElement(tag),{textContent:text,className:css??''});
let chain, account, vault, transactionBusy=false;
const provider=()=>window.ethereum;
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
    state.payments?'Background payment queue enabled':'Background payment queue disabled',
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
submit('background-pay',async ({paymentToken,amount,recipient})=>{
  if(!confirm('Queue '+amount+' HYPE on '+chain.name+' to '+recipient+'?'))return;
  const headers=chain.paymentTokenRequired?{authorization:'Bearer '+paymentToken}:{};
  await api('payments','POST',{amount,recipient},headers);
  $('#background-pay').reset();
  notice('Payment queued. Follow its status in Workspace.');
  await refresh();
});
refresh().catch(e=>notice(e.message,true));
refreshRuntime().catch(()=>{});
setInterval(()=>refreshRuntime().catch(()=>{}),5000);
setInterval(()=>refresh().catch(()=>{}),2000);

const rpc=(method,params=[])=>{
  if(!provider())throw new Error('Install or open a browser wallet.');
  return provider().request({method,params});
};
const hex=number=>'0x'+BigInt(number).toString(16);
const addr=value=>{
  if(!/^0x[\da-f]{40}$/i.test(value))throw new Error('Enter a valid wallet address.');
  return value.slice(2).toLowerCase().padStart(64,'0');
};
const word=value=>{
  const integer=BigInt(value);
  if(integer<0n||integer>=2n**256n)throw new Error('Amount is out of range.');
  return integer.toString(16).padStart(64,'0');
};
const wei=value=>{
  if(!/^\d{1,30}(\.\d{1,18})?$/.test(value))throw new Error('Enter a HYPE amount with up to 18 decimal places.');
  const [whole,fraction='']=value.split('.');
  return BigInt(whole+fraction.padEnd(18,'0'));
};
const hype=value=>{
  const amount=BigInt(value).toString().padStart(19,'0');
  const fraction=amount.slice(-18).replace(/0+$/,'');
  return amount.slice(0,-18)+(fraction?'.'+fraction:'')+' HYPE';
};
const loadChain=api('chain').then(config=>{chain=config;
  $('#background-pay').hidden=!chain.backgroundPayments;
  const paymentToken=$('#payment-token');
  paymentToken.required=Boolean(chain.paymentTokenRequired);
  paymentToken.closest('label').hidden=!chain.paymentTokenRequired;
  $('#wallet-status').textContent='Connect a browser wallet to use '+chain.name+' (chain '+chain.id+').';
  $('#deploy').textContent='Deploy a vault on '+chain.name;
  return config;}).catch(error=>{notice(error.message,true);return null;});
async function ensureChain() {
  await loadChain;
  if(!chain)throw new Error('Chain configuration could not be loaded. Refresh and try again.');
  const id=hex(chain.id);
  if(BigInt(await rpc('eth_chainId'))===BigInt(id))return;
  try {await rpc('wallet_switchEthereumChain',[{chainId:id}]);}
  catch(e){
    if(e.code!==4902)throw e;
    if(!chain.publicRpc)throw new Error('Add '+chain.name+' ('+chain.id+') to your wallet, or configure a public RPC for Avelo.');
    await rpc('wallet_addEthereumChain',[{chainId:id,chainName:chain.name,rpcUrls:[chain.publicRpc],nativeCurrency:{name:'HYPE',symbol:'HYPE',decimals:18}}]);
    await rpc('wallet_switchEthereumChain',[{chainId:id}]);
  }
  if(BigInt(await rpc('eth_chainId'))!==BigInt(id))throw new Error('Switch to '+chain.name+' to continue.');
}
const callData=(signature,...words)=>{
  const selector=chain?.artifact?.methods?.[signature];
  if(!selector)throw new Error('Compile AgentVault and restart Avelo.');
  return '0x'+selector+words.join('');
};
let vaultRequest=0;
function resetVault() {
  vaultRequest++;
  vault=undefined;
  $('#controls').hidden=true;
  $('#vault-info').replaceChildren();
}
async function inspect(address) {
  resetVault();
  const request=vaultRequest;
  addr(address);
  await ensureChain();
  const code=await rpc('eth_getCode',[address,'latest']);
  if(code==='0x')throw new Error('No contract was found at this address on '+chain.name+'.');
  const block=await rpc('eth_getBlockByNumber',['latest',false]);
  const day=BigInt(block.timestamp)/86400n;
  const read=(method,...args)=>rpc('eth_call',[{to:address,data:callData(method,...args)},block.number]);
  const [owner,operator,daily,per,balance,spent]=await Promise.all([
    read('owner()'),read('operator()'),read('dailyLimit()'),read('paymentLimit()'),
    rpc('eth_getBalance',[address,block.number]),read('spent(uint256)',word(day))
  ]);
  if([owner,operator,daily,per,spent].some(value=>!/^0x[0-9a-f]{64}$/i.test(value)))throw new Error('This address does not expose the AgentVault interface.');
  if(request!==vaultRequest)return;
  vault=address;
  $('#attach input').value=address;
  localStorage.setItem('letronna:vault:'+chain.id,address);
  $('#vault-info').replaceChildren(...[
    'Vault '+vault,'Balance '+hype(balance),'Owner 0x'+owner.slice(-40),'Operator 0x'+operator.slice(-40),
    'Daily limit '+hype(daily),'Spent today (UTC) '+hype(spent),
    'Remaining today '+hype(BigInt(daily)>BigInt(spent)?BigInt(daily)-BigInt(spent):0n),'Per-payment limit '+hype(per)
  ].map(text=>make('p',text)));
  $('#controls').hidden=false;
  for (const id of ['policy','allow','withdraw']) $('#'+id).hidden=account?.toLowerCase()!=='0x'+owner.slice(-40).toLowerCase();
  $('#pay').hidden=account?.toLowerCase()!=='0x'+operator.slice(-40).toLowerCase();
}
async function connect() {
  const [address]=await rpc('eth_requestAccounts');
  if(!address)throw new Error('No wallet account selected.');
  await ensureChain();
  account=address;
  $('#connect').textContent=address.slice(0,6)+'…'+address.slice(-4);
  $('#wallet-status').textContent=address;
  const saved=localStorage.getItem('letronna:vault:'+chain.id)||chain.address;
  if(saved)await inspect(saved);
}
$('#connect').onclick=()=>{history.replaceState(null,'','#wallet');showCurrentView();connect().catch(e=>notice(e.message,true));};
function walletChanged() {
  resetVault();
  account=undefined;
  $('#connect').textContent='Connect wallet';
  $('#wallet-status').textContent='Reconnect your wallet to use the vault.';
}
provider()?.on?.('accountsChanged',walletChanged);
provider()?.on?.('chainChanged',walletChanged);
async function transaction(options) {
  if(transactionBusy)throw new Error('Wait for the current wallet operation.');
  transactionBusy=true;
  try {
    if(!account)await connect();
    await ensureChain();
    const [from]=await rpc('eth_accounts');
    if(!from)throw new Error('Reconnect your wallet.');
    const hash=await rpc('eth_sendTransaction',[{from,...options}]);
    notice('Awaiting Elysium confirmation for '+hash);
    for(let i=0;i<45;i++) {
      if(BigInt(await rpc('eth_chainId'))!==BigInt(chain.id))throw new Error('Switch back to Elysium to verify '+hash);
      const receipt=await rpc('eth_getTransactionReceipt',[hash]);
      if(receipt) {
        if(BigInt(receipt.status)!==1n)throw new Error('Transaction reverted: '+hash);
        notice('Confirmed on Elysium: '+hash);
        return receipt;
      }
      await new Promise(resolve=>setTimeout(resolve,1500));
    }
    throw new Error('Confirmation is still pending: '+hash);
  } finally {transactionBusy=false;}
}
submit('attach',async data=>{if(!account)await connect();await inspect(data.address);});
$('#deploy').onclick=async()=>{
  try {
    if(!account)await connect();
    if(!chain.artifact)throw new Error('Compile AgentVault before deployment.');
    const {contractAddress}=await transaction({data:chain.artifact.bytecode+addr(account)});
    if(!contractAddress)throw new Error('The receipt has no deployed vault address.');
    await inspect(contractAddress);
  }catch(error){notice(error.message,true);}
};
function vaultTransaction(id,build) {
  submit(id,async data=>{
    const address=vault;
    if(!address)throw new Error('Load a vault first.');
    await transaction({to:address,...build(data)});
    await inspect(address);
  });
}
vaultTransaction('fund',data=>({value:hex(wei(data.amount))}));
vaultTransaction('policy',data=>({data:callData('setPolicy(address,uint256,uint256)',addr(data.operator),word(wei(data.daily)),word(wei(data.per)))}));
vaultTransaction('allow',data=>({data:callData('setRecipient(address,bool)',addr(data.recipient),word(data.enabled?1:0))}));
vaultTransaction('pay',data=>({data:callData('pay(bytes32,address,uint256)',crypto.randomUUID().replaceAll('-','').padStart(64,'0'),addr(data.recipient),word(wei(data.amount)))}));
vaultTransaction('withdraw',data=>({data:callData('withdraw(uint256)',word(wei(data.amount)))}));
