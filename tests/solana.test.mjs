import test from 'node:test';
import assert from 'node:assert/strict';
import * as sdk from '@solana/web3.js';
import {pay,paymentRequest} from '../payments.mjs';
import {vaultClient,lamports,sol,mainnet,genesis,size} from '../public/solana.mjs';
const random=()=>sdk.Keypair.generate().publicKey;
test('exact SOL precision and valid recipients',()=>{
  assert.equal(sol(lamports('10.000000001')),'10.000000001 SOL');
  for(const value of ['0','-1','1e3','0.0000000001','18446744074',1])assert.throws(()=>lamports(value));
  assert.throws(()=>paymentRequest({amount:'1',recipient:'0x'+'a'.repeat(40)}));
});
test('rejects legacy jobs and other networks before signing',async()=>{
  await assert.rejects(pay({notes:'{"chainId":99901}'},{}),/another network/);
  await assert.rejects(mainnet({getGenesisHash:async()=>'devnet'}));
  await mainnet({getGenesisHash:async()=>genesis});
});
test('vault layout, policy, recipient and sequence match Rust',async()=>{
  const {inspect,instruction}=vaultClient(sdk);
  const data=Buffer.alloc(size),program=random(),vault=random(),operator=random(),to=random();
  operator.toBuffer().copy(data,32);
  data.writeBigUInt64LE(12n,96);
  to.toBuffer().copy(data,104);
  const state=await inspect({getAccountInfo:async()=>({owner:program,data})},program,vault);
  const request={amount:'1.25',recipient:String(to)};
  const ix=instruction(program,vault,operator,'pay',request,state);
  assert.equal(ix.data.toString('hex'),'03807c814a000000000c00000000000000');
  assert.throws(()=>instruction(program,vault,random(),'pay',request,state));
  assert.throws(()=>instruction(program,vault,operator,'pay',{...request,recipient:String(random())},state));
  assert.equal(instruction(program,vault,operator,'policy',{operator:String(operator),daily:'1',per:'0'}).data.length,49);
});
test('browser SDK builds and signs a vault transfer offline',async()=>{
  const {readFile}=await import('node:fs/promises');
  const {runInNewContext}=await import('node:vm');
  const code=await readFile(new URL('../node_modules/@solana/web3.js/lib/index.iife.min.js',import.meta.url),'utf8');
  const browser=runInNewContext(code+';solanaWeb3',{crypto,TextEncoder,TextDecoder,Uint8Array,ArrayBuffer,fetch,URL,console,setTimeout,clearTimeout});
  const actor=browser.Keypair.generate(),recipient=String(random());
  const {key,instruction}=vaultClient(browser);
  const ix=instruction(key(String(random())),key(String(random())),actor.publicKey,'pay',
    {amount:'0.1',recipient},{seq:9n,operator:String(actor.publicKey),recipients:[recipient]});
  const tx=new browser.Transaction({recentBlockhash:String(random()),feePayer:actor.publicKey}).add(ix);
  tx.sign(actor);
  assert.ok(tx.serialize().length);
});

test('worker refuses queued payments without invoking a signer',async()=>{
  const {step}=await import('../worker.mjs');
  let error;
  await step({enqueueSchedules(){},claim:()=>({kind:'payment'}),finish:(_,result,message)=>{error=message;}});
  assert.equal(error,'Automated payments are disabled.');
});

test('manual transfer requires review and a wallet signature before broadcast',async()=>{
  const {readFile}=await import('node:fs/promises');
  const {runInNewContext}=await import('node:vm');
  const app=await readFile(new URL('../public/app.js',import.meta.url),'utf8');
  const sender=sdk.Keypair.generate(),recipient=String(random());
  let transfer,approved=false,signatures=0,broadcasts=0;
  const wallet={publicKey:sender.publicKey,signTransaction(tx){
    signatures++;tx.sign(sender);return tx;
  }};
  const rpc={
    getGenesisHash:async()=>genesis,getBalance:async()=>100000000,
    getLatestBlockhash:async()=>({blockhash:String(random()),lastValidBlockHeight:120}),
    getFeeForMessage:async()=>({value:5000}),
    sendRawTransaction:async raw=>{
      const tx=sdk.Transaction.from(raw);
      assert.ok(tx.verifySignatures());
      const decoded=sdk.SystemInstruction.decodeTransfer(tx.instructions[0]);
      assert.equal(decoded.lamports,10000000n);
      assert.equal(String(decoded.toPubkey),recipient);
      broadcasts++;return 'mock';
    },
    getSignatureStatus:async()=>({value:{confirmationStatus:'confirmed'}})
  };
  const element={replaceChildren(){},reset(){}};
  runInNewContext(app.slice(app.indexOf("submit('send',")),{
    submit:(_,fn)=>{transfer=fn;},account:wallet.publicKey,wallet,sdk,rpc,transactionBusy:false,
    mainnet,sol,lamports,confirm:()=>approved,$:()=>element,make:()=>({}),balance:async()=>{}
  });
  const data={recipient,amount:'0.01'};
  await transfer(data);
  assert.equal(signatures,0);
  assert.equal(broadcasts,0);
  approved=true;
  await transfer(data);
  assert.equal(signatures,1);
  assert.equal(broadcasts,1);
});
