import {createHmac,createPublicKey,timingSafeEqual,verify} from 'node:crypto';

export function safeEqual(left,right) {
  const a=Buffer.from(left||''),b=Buffer.from(right||'');
  return a.length===b.length&&timingSafeEqual(a,b);
}
const fresh=time=>/^\d{10}$/.test(time||'')&&Math.abs(Date.now()/1000-Number(time))<=300;
function textTask(input) {
  if(typeof input!=='string')return null;
  const text=input.trim().slice(0,12000);
  return text?{goal:text.split('\n')[0].slice(0,160),notes:text}:null;
}
function parse(raw) {
  try {return JSON.parse(raw);} catch{return null;}
}
export function inbound(service,headers,raw) {
  if(service==='telegram') {
    const secret=process.env.LETRONNA_TELEGRAM_SECRET;
    if(!secret||!safeEqual(secret,headers['x-telegram-bot-api-secret-token']))return {status:401};
    const data=parse(raw);
    const chat=String(data?.message?.chat?.id??'');
    if(!process.env.LETRONNA_TELEGRAM_CHAT || !safeEqual(chat,process.env.LETRONNA_TELEGRAM_CHAT))return {status:403};
    const text=data?.message?.text;
    const match=text?.match(/^\/run(?:@\w+)?\s+([\s\S]+)/);
    const input=textTask(match?.[1]);
    if(input&&Number.isSafeInteger(data.update_id)) {
      return {input,event:'telegram:'+data.update_id,response:{
        method:'sendMessage',chat_id:chat,text:'Avelo queued your task. Open the Runs tab in the Avelo workspace to follow it.'
      }};
    }
    if(/^\/(?:start|run)(?:@\w+)?\s*$/.test(text||'')) {
      return {response:{method:'sendMessage',chat_id:chat,text:'Send /run followed by your task. For example: /run Create a launch checklist.'}};
    }
    return {response:{ok:true}};
  }
  if(service==='slack') {
    const secret=process.env.LETRONNA_SLACK_SIGNING_SECRET;
    const time=headers['x-slack-request-timestamp'];
    if(!secret||!fresh(time))return {status:401};
    const signature='v0='+createHmac('sha256',secret).update('v0:'+time+':').update(raw).digest('hex');
    if(!safeEqual(signature,headers['x-slack-signature']))return {status:401};
    const data=new URLSearchParams(raw.toString());
    if(!process.env.LETRONNA_SLACK_TEAM || data.get('team_id')!==process.env.LETRONNA_SLACK_TEAM)return {status:403};
    const input=textTask(data.get('text'));
    return input&&data.get('trigger_id')?{input,event:'slack:'+data.get('trigger_id'),response:{response_type:'ephemeral',text:'Letronna queued the workflow.'}}
      :{response:{response_type:'ephemeral',text:'Provide an objective to queue a workflow.'}};
  }
  if(service==='discord') {
    const key=process.env.LETRONNA_DISCORD_PUBLIC_KEY;
    const time=headers['x-signature-timestamp'], signature=headers['x-signature-ed25519'];
    if(!/^[a-f\d]{64}$/i.test(key||'')||!fresh(time)||!/^[a-f\d]{128}$/i.test(signature||''))return {status:401};
    const publicKey=createPublicKey({format:'der',type:'spki',key:Buffer.from('302a300506032b6570032100'+key,'hex')});
    if(!verify(null,Buffer.concat([Buffer.from(time),raw]),publicKey,Buffer.from(signature,'hex')))return {status:401};
    const data=parse(raw);
    if(data?.type===1)return {response:{type:1}};
    if(!process.env.LETRONNA_DISCORD_GUILD || data?.guild_id!==process.env.LETRONNA_DISCORD_GUILD)return {status:403};
    const input=textTask(data?.data?.options?.find(item=>item.name==='objective')?.value);
    return data?.data?.name==='run'&&data?.id&&input?
      {input,event:'discord:'+data.id,response:{type:4,data:{content:'Letronna queued the workflow.',flags:64}}}
      :{response:{type:4,data:{content:'Use /run with an objective.',flags:64}}};
  }
  return {status:404};
}
