import {getQuickJS,shouldInterruptAfterDeadline} from 'quickjs-emscripten';

const chunks=[];
let size=0;
for await(const chunk of process.stdin) {
  size+=chunk.length;
  if(size>64000)throw new Error('Script exceeds the input limit.');
  chunks.push(chunk);
}

const quick=await getQuickJS();
const runtime=quick.newRuntime();
runtime.setMemoryLimit(16*1024*1024);
runtime.setMaxStackSize(512*1024);
runtime.setInterruptHandler(shouldInterruptAfterDeadline(Date.now()+1200));
const vm=runtime.newContext();
try {
  const result=vm.evalCode(Buffer.concat(chunks).toString(),'workspace-script.js',{type:'global'});
  if(result.error) {
    result.error.dispose();
    throw new Error('Script threw an error or exceeded its execution limits.');
  }
  try {
    const type=vm.typeof(result.value);
    if(type==='undefined')console.log('Script completed without a return value.');
    else if(['string','number','boolean','bigint'].includes(type))console.log(vm.getString(result.value).slice(0,16000));
    else console.log('Script completed. End the script with JSON.stringify(value) to print structured results.');
  } finally {result.value.dispose();}
} finally {vm.dispose();runtime.dispose();}
