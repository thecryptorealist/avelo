const directory=()=>new Set((process.env.LETRONNA_WEB_ORIGINS||'').split(',').map(value=>value.trim()).filter(Boolean));
export const filename=/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/;

export async function readPublicPage(value) {
  const url=new URL(value);
  if(url.protocol!=='https:'||url.username||url.password||!directory().has(url.origin)) {
    throw new Error('Web source must have an approved HTTPS origin.');
  }
  const response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(8000)});
  const type=response.headers.get('content-type')||'';
  if(!response.ok||!/^text\/(plain|markdown|html)(?:;|$)/i.test(type)) {
    throw new Error('Approved source did not return a readable text document.');
  }
  const reader=response.body?.getReader();
  const chunks=[];
  let size=0;
  if(reader)while(true) {
    const {value,done}=await reader.read();
    if(done)break;
    size+=value.length;
    if(size>130000){await reader.cancel();throw new Error('Web source exceeds size limit.');}
    chunks.push(value);
  }
  const source=Buffer.concat(chunks).toString();
  return {url:url.href,text:type.startsWith('text/html')
    ?source.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,' ').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim()
    :source.trim()};
}

export async function gather(job,store) {
  const sourceLines=job.notes.split(/\r?\n/);
  const sources=[];
  const notes=[];
  for(const line of sourceLines) {
    if(sources.length>=4 && /^(file|web):\s/.test(line))throw new Error('A run supports up to four source documents.');
    const directive=line.match(/^(file|web):\s+(.+)$/);
    if(!directive) {notes.push(line);continue;}
    const [,kind,value]=directive;
    if(kind==='file') {
      const text=filename.test(value)?await store.getFile(value):undefined;
      if(text===undefined)throw new Error('Workspace file was not found.');
      sources.push({name:value,text:text.slice(0,10000)});
    }else{
      const page=await readPublicPage(value);
      sources.push({name:page.url,text:page.text.slice(0,10000)});
    }
  }
  return {notes:notes.join('\n'),sources};
}
