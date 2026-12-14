import * as sdk from '@solana/web3.js';
import bs58 from 'bs58';
import {vaultClient,mainnet,lamports} from './public/solana.mjs';
const {key,inspect,instruction}=vaultClient(sdk);
const env=process.env;
export const chain={
  id:'mainnet-beta',name:'Solana Mainnet',symbol:'SOL',
  publicRpc:env.SOLANA_PUBLIC_RPC_URL||'https://api.mainnet-beta.solana.com',
  program:env.SOLANA_PROGRAM_ID||'',address:env.SOLANA_VAULT_ADDRESS||'',
  paymentTokenRequired:true
};
if(new URL(chain.publicRpc).protocol!=='https:')throw Error('Use an HTTPS Solana endpoint.');
export function paymentConfigured(){
  try{
    key(chain.program);
    key(chain.address);
    return env.LETRONNA_BACKGROUND_PAYMENTS==='1' && env.LETRONNA_PAYMENT_TOKEN?.length>=24;
  }catch{return false;}
}
export function paymentRequest(data){
  const recipient=key(data?.recipient).toBase58();
  lamports(data.amount);
  return {recipient,amount:data.amount,program:chain.program,vault:chain.address};
}
export async function pay(job,store){
  const payload=JSON.parse(job.notes);
  if(payload.chainId!==chain.id||payload.program!==chain.program||payload.vault!==chain.address)
    throw Error('Payment belongs to another network or vault.');
  if(env.LETRONNA_BACKGROUND_PAYMENTS!=='1'||!env.SOLANA_RPC_URL?.startsWith('https://'))throw Error('Solana worker disabled or missing HTTPS RPC.');
  const {recipient,amount}=paymentRequest(payload);
  let saved=await store.payment(job.id);
  if(!saved&&await store.hasPendingPayment(job.id)){await store.defer(job);return null;}
  const rpc=new sdk.Connection(env.SOLANA_RPC_URL,'confirmed');
  await mainnet(rpc);
  if(!saved){
    let signer;
    try{signer=sdk.Keypair.fromSecretKey(Uint8Array.from(JSON.parse(env.SOLANA_OPERATOR_SECRET)));}
    catch{throw Error('Configure a dedicated Solana operator keypair.');}
    const program=key(chain.program),address=key(chain.address);
    const state=await inspect(rpc,program,address);
    const tx=new sdk.Transaction({...await rpc.getLatestBlockhash(),feePayer:signer.publicKey})
      .add(instruction(program,address,signer.publicKey,'pay',payload,state));
    tx.sign(signer);
    if(!await store.savePayment(job,bs58.encode(tx.signature),tx.serialize().toString('base64'))){
      await store.defer(job);return null;
    }
    saved=await store.payment(job.id);
    await store.log(job,'Solana payment signed');
  }
  const {value:status}=await rpc.getSignatureStatus(saved.hash,{searchTransactionHistory:true});
  if(status?.err)throw Error('Solana transaction failed. '+saved.hash);
  if(status?.confirmationStatus==='finalized')return {filename:'solana-receipt.txt',content:[
    chain.name,'https://explorer.solana.com/tx/'+saved.hash,'Vault '+chain.address,'Recipient '+recipient,amount+' SOL'
  ].join('\n')};
  if(Date.now()-saved.created>1800000)throw Error('Check transaction before retrying. '+saved.hash);
  if(!status){
    try{await rpc.sendRawTransaction(Buffer.from(saved.raw,'base64'),{maxRetries:2});}
    catch{await store.log(job,'Submission uncertain. Checking '+saved.hash);}
  }
  await store.defer(job);
  return null;
}
