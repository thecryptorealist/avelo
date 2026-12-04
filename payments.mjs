import {Contract,FetchRequest,JsonRpcProvider,Wallet,isAddress,parseEther,id,keccak256} from 'ethers';

export function paymentConfigured() {
  return Boolean(process.env.ELYSIUM_RPC_URL&&/^0x[a-f\d]{64}$/i.test(process.env.LETRONNA_OPERATOR_KEY||'')&&isAddress(process.env.ELYSIUM_VAULT_ADDRESS||''));
}
export function paymentRequest(data) {
  if(!isAddress(data?.recipient||'')||typeof data.amount!=='string'||!/^\d{1,25}(\.\d{1,18})?$/.test(data.amount)||parseEther(data.amount)<=0n)
    throw new Error('Enter a valid recipient and positive testnet HYPE amount.');
  return {recipient:data.recipient,amount:data.amount};
}

export async function pay(job,store) {
  if(!paymentConfigured())throw new Error('Configure the Elysium operator before queuing payments.');
  if(!await store.payment(job.id)&&await store.hasPendingPayment(job.id)){await store.defer(job);return null;}
  const transport=new FetchRequest(process.env.ELYSIUM_RPC_URL);
  transport.timeout=8000;
  const rpc=new JsonRpcProvider(transport,99801,{batchMaxCount:1});
  try {
    if((await rpc.getNetwork()).chainId!==99801n)throw new Error('The RPC must be Elysium Testnet.');
    const {recipient,amount}=paymentRequest(JSON.parse(job.notes));
    const signer=new Wallet(process.env.LETRONNA_OPERATOR_KEY,rpc);
    const vault=new Contract(process.env.ELYSIUM_VAULT_ADDRESS,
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
          'Chain: 99801','Transaction: '+tx.hash,'Vault: '+process.env.ELYSIUM_VAULT_ADDRESS,'Recipient: '+recipient,'Amount: '+amount+' testnet HYPE'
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
