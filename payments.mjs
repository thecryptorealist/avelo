import {Contract,FetchRequest,JsonRpcProvider,Wallet,isAddress,parseEther,id,keccak256} from 'ethers';

export const mainnetVault={
  id:99901,
  publicRpc:'https://rpc.elysium.kinetiq.xyz',
  address:'0x391b2349F137aA319cdD2f9EB4362b55E21140e3'
};
function paymentNetwork() {
  if(process.env.RAILWAY_PUBLIC_DOMAIN?.trim()) {
    if(process.env.LETRONNA_BACKGROUND_PAYMENTS!=='1'||!(process.env.LETRONNA_PAYMENT_TOKEN?.length>=24))return null;
    return {...mainnetVault,key:process.env.LETRONNA_MAINNET_OPERATOR_KEY};
  }
  return {id:99801,publicRpc:process.env.ELYSIUM_RPC_URL,address:process.env.ELYSIUM_VAULT_ADDRESS,key:process.env.LETRONNA_OPERATOR_KEY};
}
export function paymentConfigured() {
  const chain=paymentNetwork();
  return Boolean(chain?.publicRpc&&/^0x[a-f\d]{64}$/i.test(chain.key||'')&&isAddress(chain.address||''));
}
export function paymentRequest(data) {
  if(!isAddress(data?.recipient||'')||typeof data.amount!=='string'||!/^\d{1,25}(\.\d{1,18})?$/.test(data.amount)||parseEther(data.amount)<=0n)
    throw new Error('Enter a valid recipient and positive HYPE amount.');
  return {recipient:data.recipient,amount:data.amount};
}

export async function pay(job,store) {
  const chain=paymentNetwork();
  if(!paymentConfigured())throw new Error('Configure the Elysium operator before queuing payments.');
  if(!await store.payment(job.id)&&await store.hasPendingPayment(job.id)){await store.defer(job);return null;}
  const payload=JSON.parse(job.notes);
  if((payload.chainId??99801)!==chain.id)throw new Error('Payment was queued for another network.');
  const transport=new FetchRequest(chain.publicRpc);
  transport.timeout=8000;
  const rpc=new JsonRpcProvider(transport,chain.id,{batchMaxCount:1});
  try {
    if((await rpc.getNetwork()).chainId!==BigInt(chain.id))throw new Error('The RPC is on the wrong Elysium network.');
    const {recipient,amount}=paymentRequest(payload);
    const signer=new Wallet(chain.key,rpc);
    const vault=new Contract(chain.address,
      ['function pay(bytes32,address,uint256)','function operator() view returns (address)'],signer);
    let tx=await store.payment(job.id);
    if(!tx) {
      if((await vault.operator()).toLowerCase()!==signer.address.toLowerCase())throw new Error('The configured signer is not the vault operator.');
      const paymentId=id('letronna:'+job.id);
      const request=await vault.pay.populateTransaction(paymentId,recipient,parseEther(amount));
      const prepared=await signer.populateTransaction(request);
      const raw=await signer.signTransaction(prepared);
      if(!await store.savePayment(job,keccak256(raw),raw)){await store.defer(job);return null;}
      tx=await store.payment(job.id);
      await store.log(job,'Elysium payment signed');
    }
    try {
      const confirmed=await rpc.getTransactionReceipt(tx.hash);
      if(confirmed) {
        if(confirmed.status!==1)throw new Error('REVERTED');
        return {filename:'elysium-receipt.txt',content:[
          'Chain: '+chain.id,'Transaction: '+tx.hash,'Vault: '+chain.address,'Recipient: '+recipient,'Amount: '+amount+' HYPE'
        ].join('\n')};
      }
      await rpc.broadcastTransaction(tx.raw);
    } catch(error) {
      if(error.message==='REVERTED')throw new Error('Elysium rejected the payment transaction.');
    }
    if(Date.now()-tx.created>1800000)throw new Error('Payment still unconfirmed. Check transaction '+tx.hash+' before retrying.');
    await store.defer(job);
    return null;
  } finally {rpc.destroy();}
}
