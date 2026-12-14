export const genesis='5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
export const size=104+32*32;
export function lamports(value,zero=false){
  if(typeof value!=='string'||!/^\d{1,11}(\.\d{1,9})?$/.test(value))throw Error('Use SOL with up to nine decimal places.');
  const [whole,part='']=value.split('.');
  const n=BigInt(whole+part.padEnd(9,'0'));
  if((!zero&&!n)||n>0xffffffffffffffffn)throw Error('Invalid SOL amount.');
  return n;
}
export function sol(n){
  const s=String(n).padStart(10,'0');
  return (s.slice(0,-9)+'.'+s.slice(-9)).replace(/\.?0+$/,'')+' SOL';
}
export async function mainnet(rpc){
  if(await rpc.getGenesisHash()!==genesis)throw Error('Expected Solana Mainnet.');
}
export function vaultClient({PublicKey,TransactionInstruction}){
  const bytes=PublicKey.default.toBuffer().constructor;
  function key(s){
    const k=new PublicKey(s);
    if(typeof s!=='string'||k.toBase58()!==s||k.equals(PublicKey.default))throw Error('Invalid Solana address.');
    return k;
  }
  function u64(n){
    const b=bytes.alloc(8);
    new DataView(b.buffer,b.byteOffset,8).setBigUint64(0,n,true);
    return b;
  }
  async function inspect(rpc,program,address){
    const a=await rpc.getAccountInfo(address);
    if(!a||!a.owner.equals(program)||a.data.length!==size||a.executable)throw Error('Invalid Avelo vault.');
    const d=a.data;
    const read=i=>new DataView(d.buffer,d.byteOffset,d.length).getBigUint64(i,true);
    const addr=i=>new PublicKey(d.slice(i,i+32)).toBase58();
    const recipients=Array.from({length:32},(_,i)=>addr(104+i*32)).filter(x=>x!==PublicKey.default.toBase58());
    return {owner:addr(0),operator:addr(32),daily:read(64),per:read(72),day:read(80),spent:read(88),seq:read(96),recipients};
  }
  function instruction(programId,address,actor,action,data={},state){
    const keys=[{pubkey:actor,isSigner:true,isWritable:true},{pubkey:address,isSigner:action==='create',isWritable:true}];
    let parts;
    switch(action){
      case 'create': parts=[[0]]; break;
      case 'policy': parts=[[1],key(data.operator).toBuffer(),u64(lamports(data.daily,true)),u64(lamports(data.per,true))]; break;
      case 'allow': parts=[[2],key(data.recipient).toBuffer(),[data.enabled?1:0]]; break;
      case 'pay':
        if(actor.toBase58()!==state.operator||!state.recipients.includes(data.recipient))throw Error('Check operator and approved recipient.');
        keys.push({pubkey:key(data.recipient),isSigner:false,isWritable:true});
        parts=[[3],u64(lamports(data.amount)),u64(state.seq)]; break;
      case 'withdraw': parts=[[4],u64(lamports(data.amount))]; break;
      default: throw Error('Unknown vault instruction.');
    }
    return new TransactionInstruction({programId,keys,data:bytes.concat(parts.map(p=>bytes.from(p)))});
  }
  return {key,inspect,instruction};
}
