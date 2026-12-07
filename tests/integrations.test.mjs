import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHmac,generateKeyPairSync,sign} from 'node:crypto';
import {inbound} from '../integrations.mjs';

test('Telegram checks its configured chat and parses a run command',()=>{
  process.env.LETRONNA_TELEGRAM_SECRET='telegram-secret';
  process.env.LETRONNA_TELEGRAM_CHAT='123';
  const payload=Buffer.from(JSON.stringify({update_id:4,message:{chat:{id:123},text:'/run Write a note'}}));
  assert.equal(inbound('telegram',{},payload).status,401);
  const request=inbound('telegram',{'x-telegram-bot-api-secret-token':'telegram-secret'},payload);
  assert.equal(request.event,'telegram:4');
  assert.equal(request.input.goal,'Write a note');
  assert.equal(request.response.method,'sendMessage');
  assert.equal(request.response.chat_id,'123');
  const start=Buffer.from(JSON.stringify({message:{chat:{id:123},text:'/start'}}));
  const help=inbound('telegram',{'x-telegram-bot-api-secret-token':'telegram-secret'},start);
  assert.equal(help.input,undefined);
  assert.match(help.response.text,/Send \/run/);
});
test('Slack verifies its signature over the exact body',()=>{
  process.env.LETRONNA_SLACK_SIGNING_SECRET='slack-secret';
  process.env.LETRONNA_SLACK_TEAM='team';
  const time=String(Math.floor(Date.now()/1000));
  const raw=Buffer.from('team_id=team&trigger_id=2&text=Write');
  const sig='v0='+createHmac('sha256','slack-secret').update('v0:'+time+':').update(raw).digest('hex');
  const headers={'x-slack-request-timestamp':time,'x-slack-signature':sig};
  assert.equal(inbound('slack',headers,raw).event,'slack:2');
  assert.equal(inbound('slack',headers,Buffer.from('tampered')).status,401);
});
test('Discord verifies a signed ping',()=>{
  const {privateKey,publicKey}=generateKeyPairSync('ed25519');
  process.env.LETRONNA_DISCORD_PUBLIC_KEY=publicKey.export({format:'der',type:'spki'}).subarray(-32).toString('hex');
  const time=String(Math.floor(Date.now()/1000));
  const raw=Buffer.from('{"type":1}');
  const signature=sign(null,Buffer.concat([Buffer.from(time),raw]),privateKey).toString('hex');
  const headers={'x-signature-timestamp':time,'x-signature-ed25519':signature};
  assert.deepEqual(inbound('discord',headers,raw).response,{type:1});
  assert.equal(inbound('discord',headers,Buffer.from('{}')).status,401);
});
