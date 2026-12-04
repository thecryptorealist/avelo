import {Contract,ContractFactory,FetchRequest,JsonRpcProvider,Transaction,Wallet,formatEther,keccak256} from 'ethers';
import {mkdir,readFile,writeFile} from 'node:fs/promises';

const chain=99801n;
const {ELYSIUM_RPC_URL:url,ELYSIUM_DEPLOYER_KEY:key}=process.env;
if(!url||!key)throw new Error('Configure the Testnet RPC and deployment wallet.');
const transport=new FetchRequest(url);
transport.timeout=10000;
const rpc=new JsonRpcProvider(transport,chain,{batchMaxCount:1});
const state=new URL('../.letronna/elysium-deployment.json',import.meta.url);
const envPath=new URL('../.env',import.meta.url);
try {
  if((await rpc.getNetwork()).chainId!==chain)throw new Error('Refusing to deploy outside Elysium Testnet 99801.');
  const signer=new Wallet(key,rpc);
  const artifact=JSON.parse(await readFile(new URL('../artifacts/AgentVault.json',import.meta.url),'utf8'));
  const factory=new ContractFactory(artifact.abi,artifact.bytecode,signer);
  const deployment=await factory.getDeployTransaction(signer.address);
  let saved=await readFile(state,'utf8').then(JSON.parse).catch(error=>{if(error.code!=='ENOENT')throw error;return undefined;});
  if(!saved&&process.env.ELYSIUM_VAULT_ADDRESS)throw new Error('An Elysium vault address is already configured.');
  if(!saved) {
    const balance=await rpc.getBalance(signer.address);
    const [gasEstimate,fee]=await Promise.all([
      rpc.estimateGas({...deployment,from:signer.address}),
      rpc.getFeeData()
    ]);
    const gasLimit=gasEstimate*12n/10n;
    const currentPrice=fee.gasPrice??fee.maxFeePerGas;
    if(!currentPrice)throw new Error('Could not get the current Elysium gas price.');
    const offered=fee.maxFeePerGas??currentPrice;
    const affordable=balance*9n/10n/gasLimit;
    const cap=offered<affordable?offered:affordable;
    const priority=fee.maxPriorityFeePerGas??0n;
    const feeSettings=fee.maxFeePerGas!==null
      ?{type:2,maxFeePerGas:cap,maxPriorityFeePerGas:priority}
      :{type:0,gasPrice:currentPrice};
    if(cap<currentPrice||cap<priority) {
      console.log('Elysium deployer:',signer.address);
      console.log('Testnet HYPE balance:',formatEther(balance));
      console.log('Minimum deployment gas allowance:',formatEther((gasLimit*currentPrice*10n+8n)/9n),'testnet HYPE');
      process.exitCode=2;
    }else{
      const raw=await signer.signTransaction(await signer.populateTransaction({...deployment,...feeSettings,gasLimit}));
      saved={hash:keccak256(raw),raw};
      await mkdir(new URL('../.letronna/',import.meta.url),{recursive:true,mode:0o700});
      await writeFile(state,JSON.stringify(saved)+'\n',{flag:'wx',mode:0o600});
    }
  }
  if(saved) {
    const tx=Transaction.from(saved.raw);
    if(tx.chainId!==chain||tx.from!==signer.address||tx.to!==null||tx.data!==deployment.data||saved.hash!==keccak256(saved.raw))
      throw new Error('Saved deployment does not match the configured contract and wallet.');
    let receipt=await rpc.getTransactionReceipt(saved.hash);
    if(!receipt) {
      try {await rpc.broadcastTransaction(saved.raw);}
      catch(error){if(error.code!=='NONCE_EXPIRED')throw error;}
      receipt=await rpc.waitForTransaction(saved.hash,1,60000);
    }
    if(receipt?.status!==1||!receipt.contractAddress)throw new Error('Deployment is pending or reverted. Transaction: '+saved.hash);
    const contract=new Contract(receipt.contractAddress,artifact.abi,rpc);
    if(await contract.owner()!==signer.address)throw new Error('Vault owner failed verification.');
    const current=await readFile(envPath,'utf8');
    const active=/^ELYSIUM_VAULT_ADDRESS=(.*)$/m.exec(current)?.[1]?.trim();
    if(active&&active.toLowerCase()!==receipt.contractAddress.toLowerCase())throw new Error('Existing vault setting differs from the confirmed deployment.');
    const entry='ELYSIUM_VAULT_ADDRESS='+receipt.contractAddress;
    await writeFile(envPath,active===undefined?current.trimEnd()+'\n'+entry+'\n':current.replace(/^ELYSIUM_VAULT_ADDRESS=.*$/m,entry));
    console.log('Confirmed Elysium vault:',receipt.contractAddress);
    console.log('Deployment transaction:',saved.hash);
  }
}finally{rpc.destroy();}
