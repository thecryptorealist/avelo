const $=s=>document.querySelector(s);
const all=s=>Array.from(document.querySelectorAll(s));
const motion=matchMedia('(prefers-reduced-motion: no-preference)');
const nav=$('nav');
if(motion.matches&&!location.hash){
  const loader=document.createElement('div');
  loader.className='loader';
  loader.setAttribute('aria-hidden','true');
  loader.innerHTML='<span>Loading</span><strong>000</strong>';
  document.body.append(loader);
  const start=performance.now();
  function count(now){
    const progress=Math.min(1,Math.max(0,(now-start)/490));
    loader.lastChild.textContent=String(Math.round(progress*100)).padStart(3,'0');
    if(progress<1)requestAnimationFrame(count);
  }
  requestAnimationFrame(count);
  setTimeout(()=>loader.remove(),1100);
}
if(motion.matches)for(const el of all('nav>a,nav summary,.btn')){
  const outer=document.createElement('span'),inner=document.createElement('span');
  outer.className='roll';
  inner.textContent=el.textContent;
  outer.append(inner);
  el.replaceChildren(outer);
}
function menu(open){
  nav.classList.toggle('open',open);
  $('#menu').setAttribute('aria-expanded',open);
}
$('#menu').onclick=()=>menu(!nav.classList.contains('open'));
function closeMenus(except){
  all('nav details').forEach(d=>{if(d!==except)d.open=false;});
}
document.addEventListener('click',e=>{
  const active=e.target.closest('summary')?.parentElement;
  closeMenus(active);
  if(!e.target.closest('header')||e.target.closest('a'))menu(false);
});
document.addEventListener('keydown',e=>{if(e.key==='Escape'){menu(false);closeMenus();}});
$('#top').onclick=e=>{e.preventDefault();scrollTo(0,0);};
let audio,enabled=false;
function tone(frequency){
  if(!enabled)return;
  const oscillator=audio.createOscillator(),gain=audio.createGain();
  oscillator.frequency.value=frequency;
  oscillator.connect(gain).connect(audio.destination);
  gain.gain.value=.035;
  gain.gain.exponentialRampToValueAtTime(.0001,audio.currentTime+.14);
  oscillator.start();oscillator.stop(audio.currentTime+.15);
}
$('#audio').onclick=()=>{
  audio??=new AudioContext();
  audio.resume();
  enabled=!enabled;
  $('#audio').setAttribute('aria-pressed',enabled);
  tone(550);
};
all('a,button,summary').forEach(node=>node.addEventListener('pointerenter',()=>tone(330)));
$('.strip div').textContent=$('.strip div').textContent.repeat(2);
const previews=[
  ['Plan the product launch','/workspace',[
    ['Brief','Launch brief\nGoal   ·   Invite the first 50 teams\nAudience   ·   Product leads\nChannel   ·   Email'],
    ['Checklist','Release checklist\n✓   Review the landing page\n✓   Test the signup flow\n□   Schedule the launch email'],
    ['Code','launch.js\nconst teams = 50\nconst seats = 3\nexport const capacity = teams * seats']]],
  ['Give agents the same context across runs.','/workspace#memory',[
    ['Memory','Team preferences\nWrite in plain English.\nKeep updates under 150 words.\nInclude a link to the source.'],
    ['Files','Project files\nlaunch-brief.md\nteam-notes.txt\nrelease-checklist.md']]],
  ['Choose when a workflow starts and how often it repeats.','/workspace',[
    ['Daily','Morning brief\nStarts at 09:00\nRepeat every 1,440 minutes'],
    ['Weekly','Weekly review\nStarts Monday at 16:00\nRepeat every 10,080 minutes']]]
];
function select(index){
  const [caption,link,items]=previews[index];
  $('#caption').textContent=caption;
  $('#try').href=link;
  all('.choices button').forEach((b,i)=>b.setAttribute('aria-pressed',i===index));
  $('.tabs').replaceChildren(...items.map(([label,text])=>{
    const b=document.createElement('button');
    b.textContent=label;
    b.onclick=()=>{
      all('.tabs button').forEach(t=>t.setAttribute('aria-pressed',t===b));
      $('#sample').textContent=text;
      if(motion.matches)$('#sample').animate([{opacity:0,transform:'translateY(14px)'},{opacity:1,transform:'none'}],{duration:380});
    };
    return b;
  }));
  $('.tabs button').click();
}
all('.choices button').forEach((b,i)=>b.onclick=()=>select(i));
select(0);
const sticky=matchMedia('(min-width:1001px) and (prefers-reduced-motion:no-preference)');
let stage=0;
function scrollPreview(){
  if(!sticky.matches)return;
  const rect=$('#workflows').getBoundingClientRect();
  const next=Math.min(2,Math.max(0,Math.floor((-rect.top/(rect.height-innerHeight))*3)));
  if(next!==stage){stage=next;select(next);}
}
addEventListener('scroll',scrollPreview,{passive:true});
scrollPreview();
if(motion.matches){
  const observer=new IntersectionObserver(entries=>entries.forEach(entry=>{
    if(!entry.isIntersecting)return;
    entry.target.animate([{opacity:0,transform:'translateY(42px)'},{opacity:1,transform:'none'}],{delay:entry.target.matches('h1,.intro')&&!location.hash?690:0,fill:'backwards',duration:650,easing:'cubic-bezier(.2,.75,.25,1)'});
    observer.unobserve(entry.target);
  }));
  all('h1,.intro,h2,.showcase,.cards a').forEach(el=>observer.observe(el));
}
const canvas=$('canvas'),ctx=canvas.getContext('2d');
let x=.78,y=.18,targetX=x,targetY=y,energy=0,frame,width,height;
function resize(){
  const ratio=Math.min(2,devicePixelRatio);
  width=canvas.clientWidth;height=canvas.clientHeight;
  canvas.width=width*ratio;canvas.height=height*ratio;
  ctx.setTransform(ratio,0,0,ratio,0,0);
  draw();
}
function draw(){
  cancelAnimationFrame(frame);
  x+=(targetX-x)*.06;y+=(targetY-y)*.06;
  energy*=.966;
  ctx.clearRect(0,0,width,height);
  const mobile=width<761;
  const radius=mobile?width*.94:width*.39;
  const cx=width*(mobile?1.27:.91+(x-.78)*.52),cy=height*(mobile?.67:.72+(y-.18)*.37);
  const fade=ctx.createLinearGradient(0,height*.03,0,height*.68);
  fade.addColorStop(0,'transparent');
  fade.addColorStop(.37,'rgba(255,188,153,'+(.17+energy*.32)+')');
  fade.addColorStop(.69,'rgba(255,78,4,'+(.08+energy*.25)+')');
  fade.addColorStop(1,'transparent');
  ctx.strokeStyle=fade;
  for(let i=0;i<12;i++){
    ctx.globalAlpha=Math.max(0,1-i/12)*(mobile?1:.48+energy*.5);
    ctx.lineWidth=mobile?6:4;
    ctx.beginPath();
    ctx.ellipse(cx,cy,radius*(1.33-i*.058),radius*(1.19-i*.063),-.55+i*.024+energy*.45,0,Math.PI*2);
    ctx.stroke();
  }
  if(motion.matches&&(Math.abs(targetX-x)+Math.abs(targetY-y)+energy>.002))frame=requestAnimationFrame(draw);
}
$('.hero').onpointermove=e=>{
  if(!motion.matches||e.pointerType==='touch')return;
  targetX=e.clientX/width;targetY=e.clientY/height;energy=Math.max(.52,energy);
  draw();
};
$('#period').onclick=()=>{energy=1;targetX=Math.random();tone(660);draw();};
window.addEventListener('resize',resize);
resize();
