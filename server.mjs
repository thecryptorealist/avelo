import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {workflows} from './workflows.mjs';
import {openDatabase} from './database.mjs';
import {inbound,safeEqual} from './integrations.mjs';
import {filename} from './tools.mjs';
import {mainnetVault,paymentConfigured,paymentRequest} from './payments.mjs';

const railwayDomain=process.env.RAILWAY_PUBLIC_DOMAIN?.trim();
const railwayOrigin=railwayDomain?new URL('https://'+railwayDomain):null;
const host=process.env.HOST || (railwayOrigin?'0.0.0.0':'127.0.0.1');
const configuredOrigin=process.env.LETRONNA_ORIGIN?new URL(process.env.LETRONNA_ORIGIN):railwayOrigin;
const token=railwayOrigin?undefined:process.env.LETRONNA_ACCESS_TOKEN;
if(host!=='127.0.0.1'&&configuredOrigin?.protocol!=='https:')
  throw new Error('Public binding requires an HTTPS origin.');
if(host!=='127.0.0.1'&&!railwayOrigin&&(!token||token.length<24))
  throw new Error('Public binding outside Railway requires an access token of at least 24 characters.');
const port=Number(process.env.PORT || 3210);
const expectedOrigins=['http://localhost:'+port,'http://127.0.0.1:'+port,configuredOrigin?.origin,railwayOrigin?.origin].filter(Boolean);
const expectedHosts=new Set(expectedOrigins.map(origin=>new URL(origin).host));
const store=await openDatabase();
const staticFiles={
  '/':['index.html','text/html; charset=utf-8'],
  '/workspace':['workspace.html','text/html; charset=utf-8'],
  '/workspace/':['workspace.html','text/html; charset=utf-8'],
  '/landing.css':['landing.css','text/css; charset=utf-8'],
  '/app.js':['app.js','text/javascript; charset=utf-8'],
  '/style.css':['style.css','text/css; charset=utf-8']
};
const landingAssetTypes={
  css:'text/css; charset=utf-8', js:'text/javascript; charset=utf-8',
  woff2:'font/woff2', wasm:'application/wasm', riv:'application/octet-stream',
  svg:'image/svg+xml', png:'image/png', jpg:'image/jpeg', jpeg:'image/jpeg',
  webp:'image/webp', mp4:'video/mp4', webm:'video/webm', avif:'image/avif'
};
function landingAsset(url) {
  let {pathname}=url;
  if(pathname==='/_next/image/') pathname=url.searchParams.get('url') || '';
  if(!/^\/(?:_next\/static|wp-content\/uploads|landing-reference)\/(?:[\w@.-]+\/)*[\w@.-]+\.[a-z0-9]+$/i.test(pathname)
    || pathname.split('/').some(segment=>segment==='..'||segment==='.')) return null;
  const extension=pathname.split('.').at(-1).toLowerCase();
  if(!Object.hasOwn(landingAssetTypes,extension)) return null;
  const file=pathname.replace(/^\/landing-reference\//,'/');
  return [new URL('./public/landing-reference'+file,import.meta.url),landingAssetTypes[extension]];
}
const chain=railwayOrigin?{
  ...mainnetVault,name:'Elysium Mainnet',symbol:'HYPE',
  backgroundPayments:paymentConfigured(),paymentTokenRequired:true
}:{
  id:99801,name:'Elysium Testnet',symbol:'HYPE',
  publicRpc:process.env.ELYSIUM_PUBLIC_RPC_URL || '',
  address:process.env.ELYSIUM_VAULT_ADDRESS || '',
  backgroundPayments:process.env.LETRONNA_BACKGROUND_PAYMENTS==='1'||paymentConfigured()
};
const json=(res,status,value)=>res.writeHead(status,{'content-type':'application/json; charset=utf-8'}).end(JSON.stringify(value));

async function rawBody(req) {
  let size=0;
  const chunks=[];
  for await(const chunk of req) {
    size+=chunk.length;
    if(size>65000) throw new Error('Request is too large.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
async function body(req) {
  if(req.headers['content-type']!=='application/json')throw new Error('Expected JSON.');
  const value=JSON.parse((await rawBody(req)).toString());
  if(value===null||typeof value!=='object'||Array.isArray(value))throw new SyntaxError('Expected a JSON object.');
  return value;
}
function authorized(req) {
  if(!token)return true;
  const [type,value='']=String(req.headers.authorization||'').split(' ');
  if(type==='Bearer')return safeEqual(token,value);
  if(type!=='Basic')return false;
  const decoded=Buffer.from(value,'base64').toString();
  return safeEqual('letronna:'+token,decoded);
}

const server=createServer(async (req,res)=>{
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Content-Security-Policy',"default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  const requestUrl=new URL(req.url,'http://localhost');
  const path=requestUrl.pathname;
  if(req.method==='GET'&&path==='/health')return json(res,200,{ok:true});
  const origin=req.headers.origin;
  // Railway supplies the original public hostname separately when forwarding requests.
  const forwardedHost=railwayOrigin && req.headers['x-forwarded-proto']==='https'
    ? req.headers['x-forwarded-host'] : undefined;
  const knownForwardedHost=forwardedHost &&
    (forwardedHost===railwayOrigin?.host || forwardedHost===configuredOrigin?.host);
  if((!expectedHosts.has(req.headers.host) && !knownForwardedHost)
    || (origin&&!expectedOrigins.includes(origin))) {
    return json(res,403,{error:'Request origin is not allowed.'});
  }
  try {
    const hook=path.match(/^\/hooks\/(telegram|discord|slack)$/);
    if(req.method==='POST'&&hook) {
      const result=inbound(hook[1],req.headers,await rawBody(req));
      if(result.status)return json(res,result.status,{error:'Webhook rejected.'});
      if(result.input)await store.queueEvent(result.event,result.input.goal,result.input.notes);
      return json(res,200,result.response);
    }
    if(req.method==='GET'&&path==='/') {
      const [file,type]=staticFiles['/'];
      res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; worker-src 'self' blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
      return res.writeHead(200,{'content-type':type}).end(await readFile(new URL('./public/'+file,import.meta.url)));
    }
    const asset=req.method==='GET' && landingAsset(requestUrl);
    if(asset) {
      const [file,type]=asset;
      const isRiveRuntime=path==='/landing-reference/@rive-app/webgl2@2.54.0/rive.wasm';
      const isRiveScene=file.pathname.endsWith('.riv');
      const canCompress=isRiveRuntime||isRiveScene;
      const acceptsGzip=canCompress && String(req.headers['accept-encoding']||'').split(',').some(coding=>{
        const [name,quality]=coding.trim().split(/\s*;\s*/);
        return name==='gzip'&&(!quality||Number(quality.replace(/^q=/,''))>0);
      });
      const readAsset=url=>readFile(url).catch(error=>{
        if(error.code!=='ENOENT') throw error;
        return null;
      });
      const compressed=acceptsGzip?await readAsset(new URL(file.href+'.gz')):null;
      const contents=compressed??await readAsset(file);
      if(contents) {
        if(canCompress) {
          res.setHeader('Vary','Accept-Encoding');
          res.setHeader('Cache-Control',isRiveRuntime?'public, max-age=31536000, immutable':'public, max-age=86400');
          if(compressed)res.setHeader('Content-Encoding','gzip');
        }
        return res.writeHead(200,{'content-type':type}).end(contents);
      }
      return json(res,404,{error:'Asset not found.'});
    }
    if(req.method==='GET'&&(path==='/favicon.ico'||path.startsWith('/favicons/')||path.startsWith('/_next/'))) {
      return json(res,404,{error:'Asset not found.'});
    }
    if(!authorized(req)) {
      if(path==='/workspace'||path==='/workspace/') {
        res.setHeader('WWW-Authenticate','Basic realm="Letronna"');
      }
      return json(res,401,{error:'Sign in with the workspace access token.'});
    }
    if(req.method==='GET'&&Object.hasOwn(staticFiles,path)) {
      const [file,type]=staticFiles[path];
      return res.writeHead(200,{'content-type':type}).end(await readFile(new URL('./public/'+file,import.meta.url)));
    }
    if(req.method==='GET'&&path==='/api/runtime') {
      const runtime=await store.runtime();
      const settings={
        telegram:Boolean(process.env.LETRONNA_TELEGRAM_SECRET&&process.env.LETRONNA_TELEGRAM_CHAT),
        discord:Boolean(process.env.LETRONNA_DISCORD_PUBLIC_KEY&&process.env.LETRONNA_DISCORD_GUILD),
        slack:Boolean(process.env.LETRONNA_SLACK_SIGNING_SECRET&&process.env.LETRONNA_SLACK_TEAM)
      };
      return json(res,200,{
        worker:runtime.worker, payments:chain.backgroundPayments, protected:Boolean(token), database:process.env.DATABASE_URL?"postgres":"sqlite",
        connectors:Object.entries(settings).map(([service,configured])=>{
          const usage=runtime.connectors.find(item=>item.service===service);
          return {service,configured,accepted:usage?.accepted??0,latest:usage?.latest??null};
        })
      });
    }
    if(req.method==='GET'&&path==='/api/state') return json(res,200,await store.state());
    if(req.method==='GET'&&path==='/api/chain') {
      const artifact=await readFile(new URL('./artifacts/AgentVault.json',import.meta.url),'utf8').then(JSON.parse).catch(()=>null);
      return json(res,200,{...chain,artifact});
    }
    if(req.method==='POST'&&path==='/api/runs') {
      const data=await body(req);
      const goal=typeof data.goal==='string'?data.goal.trim():'';
      const notes=typeof data.notes==='string'?data.notes.trim():'';
      const due=data.due===undefined||data.due===''?Date.now():typeof data.due==='string'?Date.parse(data.due):NaN;
      if(!workflows.includes(data.kind)||!goal||goal.length>160||notes.length>16000||!Number.isFinite(due))
        return json(res,400,{error:'Choose a workflow, enter an objective, and verify the schedule.'});
      const interval=Number(data.repeatMinutes||0);
      if(!Number.isInteger(interval)||interval<0||interval>43200||(interval>0&&interval<5))
        return json(res,400,{error:'Recurring runs must be 5 to 43,200 minutes apart.'});
      return json(res,201,{id:interval?await store.schedule(data.kind,goal,notes,due,interval*60000):await store.queue(data.kind,goal,notes,due)});
    }
    if(req.method==='POST'&&path==='/api/files') {
      const data=await body(req);
      if(typeof data.name!=='string'||!filename.test(data.name)||typeof data.content!=='string'||data.content.length>32000)
        return json(res,400,{error:'Provide a plain filename and up to 32,000 characters.'});
      await store.putFile(data.name,data.content);
      return json(res,201,{ok:true});
    }
    const file=path.match(/^\/api\/files\/([a-zA-Z0-9][a-zA-Z0-9._-]{0,79})$/);
    if(req.method==='GET'&&file) {
      const content=await store.getFile(file[1]);
      if(content!==undefined)return res.writeHead(200,{'content-type':'text/plain; charset=utf-8','content-disposition':'attachment; filename="'+file[1]+'"'}).end(content);
    }
    if(req.method==='DELETE'&&file)return await store.deleteFile(file[1])?json(res,200,{ok:true}):json(res,404,{error:'File not found.'});
    if(req.method==='POST'&&path==='/api/payments') {
      if(!chain.backgroundPayments)return json(res,503,{error:'Configure the Elysium background signer first.'});
      if(railwayOrigin&&!safeEqual('Bearer '+process.env.LETRONNA_PAYMENT_TOKEN,req.headers.authorization))
        return json(res,403,{error:'A valid operator payment token is required.'});
      const data=await body(req);
      let payment;
      try{payment=paymentRequest(data);}catch(error){return json(res,400,{error:error.message});}
      return json(res,201,{id:await store.queue('payment','Pay '+payment.amount+' HYPE to '+payment.recipient,JSON.stringify({...payment,chainId:chain.id}),Date.now())});
    }
    if(req.method==='POST'&&path==='/api/memory') {
      const data=await body(req);
      const note=typeof data.note==='string'?data.note.trim():'';
      if(!note||note.length>1000)return json(res,400,{error:'Enter an instruction of up to 1,000 characters.'});
      await store.remember(note);
      return json(res,201,{ok:true});
    }
    const retry=path.match(/^\/api\/runs\/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})\/retry$/);
    if(req.method==='POST'&&retry) {
      const previous=await store.run(retry[1]);
      if(!previous)return json(res,404,{error:'Run not found.'});
      if(!workflows.includes(previous.kind)||!['completed','failed','cancelled'].includes(previous.status))
        return json(res,409,{error:'Only ended workflow runs can be queued again.'});
      return json(res,201,{id:await store.queue(previous.kind,previous.goal,previous.notes,Date.now())});
    }
    const item=path.match(/^\/api\/(memory|runs|artifacts|logs|schedules)\/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/);
    if(item) {
      const [,collection,id]=item;
      if(req.method==='GET'&&collection==='runs') {
        const run=await store.run(id);
        return run?json(res,200,{...run,activity:await store.logs(id)}):json(res,404,{error:'Run not found.'});
      }
      if(req.method==='GET'&&collection==='logs')return json(res,200,await store.logs(id));
      if(req.method==='DELETE'&&collection==='schedules'){await store.unschedule(id);return json(res,200,{ok:true});}
      if(req.method==='DELETE'&&collection==='memory') {await store.forget(id);return json(res,200,{ok:true});}
      if(req.method==='DELETE'&&collection==='runs') return await store.cancel(id)?json(res,200,{ok:true}):json(res,409,{error:'This run has already ended.'});
      if(req.method==='GET'&&collection==='artifacts') {
        const result=await store.artifact(id);
        if(result)return res.writeHead(200,{'content-type':'text/plain; charset=utf-8','content-disposition':'attachment; filename="'+result.filename+'"'}).end(result.artifact);
      }
    }
    return json(res,404,{error:'Not found.'});
  } catch(error) {
    if(error instanceof SyntaxError || error.message==='Expected JSON.' || error.message==='Request is too large.') {
      if(!res.destroyed)return json(res,400,{error:'Invalid request body.'});
      return;
    }
    console.error(error.message);
    return json(res,500,{error:'Letronna could not complete the request.'});
  }
});
server.listen(port,host,()=>{
  console.log('Letronna listening on '+host+':'+port);
  // Railway runs the web server and worker together so both use the same queue.
  if(!railwayOrigin)return;
  const worker=spawn(process.execPath,[fileURLToPath(new URL('./worker.mjs',import.meta.url))],{stdio:'inherit'});
  let stopping=false;
  const stop=()=>{
    if(stopping)return;
    stopping=true;
    worker.kill('SIGTERM');
    server.close(()=>{void store.close();});
  };
  const workerFailed=()=>{
    if(stopping)return;
    console.error('Avelo’s Railway worker stopped unexpectedly.');
    process.exitCode=1;
    stop();
  };
  worker.once('error',workerFailed);
  worker.once('exit',workerFailed);
  process.once('SIGINT',stop);
  process.once('SIGTERM',stop);
});
