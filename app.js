'use strict';
const $=id=>document.getElementById(id);
const COLORS=['#17e81e','#ff1a24','#ffd90a','#1289ff','#ff8a0a'];
/* button stacks, top to bottom: same order on both sides */
const LAYOUT={easy:[0,1,2],medium:[0,1,2,3],hard:[0,1,2,3,4],expert:[0,1,2,3,4]};
const AUDIO=/\.(ogg|opus|mp3|wav|m4a)$/i;
const store={get:(k,d)=>{try{return localStorage.getItem('ih_'+k)??d}catch{return d}},set:(k,v)=>{try{localStorage.setItem('ih_'+k,v)}catch{}}};
let diff=store.get('diff','easy');
/* A: every colour on both sides. B: colours split between the two thumbs. */
const SPLIT={easy:{L:[0,1,2],R:[0,1,2]},medium:{L:[0,1],R:[2,3]},hard:{L:[0,1,2],R:[2,3,4]},expert:{L:[0,1,2],R:[2,3,4]}};
SPLIT.C={easy:{L:[0,1,2],R:[0,1,2]},medium:{L:[0,2],R:[1,3]},hard:{L:[0,2,4],R:[1,3,4]},expert:{L:[0,2,4],R:[1,3,4]}};
let controls=store.get('controls','A');
/* tap: hit every note. slide: hit once, then hold for repeats. hold: anything you're holding hits */
const MODES={tap:'Regular',slide:'Hit + hold',hold:'Hold'};
let mode=store.get('mode','slide'); if(!MODES[mode]) mode='slide';
/* landscape: colour buttons on both sides. portrait: tap the circles at the bottom of the highway */
let layout=store.get('layout','landscape')==='portrait'?'portrait':'landscape';
/* portrait B: a diagonal band of buttons fanned around the bottom right corner, where the thumb comes from.
   p = how far left of the right edge, q = how far up, both 0..1 of the button area. The band is LO<=p+q<=HI */
let pstyle=store.get('pstyle','A')==='B'?'B':'A';
/* controller mode: no colour buttons on screen, the highway gets the room */
let padless=store.get('padless','0')==='1';
const slanted=()=>!padless&&layout==='portrait'&&pstyle==='B';
/* Coordinates: X from the left of the button area, Y up from its bottom. */
function clipHalf(pts,f){ /* keep the part of a polygon where f(point)>=0 */
  return pts.flatMap((a,i)=>{
    const b=pts[(i+1)%pts.length], fa=f(a), fb=f(b), out=fa>=0?[a]:[];
    if ((fa>=0)!==(fb>=0)){ const k=fa/(fa-fb); out.push([a[0]+(b[0]-a[0])*k,a[1]+(b[1]-a[1])*k]); }
    return out;
  });
}
const area=p=>Math.abs(p.reduce((s,a,i)=>{const b=p[(i+1)%p.length];return s+a[0]*b[1]-b[0]*a[1]},0))/2;
/* The band runs from the bottom left corner to the top right corner. It is cut straight across so the
   middle colours get equal shares; the two end colours, which fill the corners, get a little less. */
const END_SHARE=0.8;
function slantCuts(w,h,n){
  const D=Math.hypot(w,h), T=Math.max(72,Math.min(100,h*0.395));
  const along=([x,y])=>(x*w+y*h)/D, off=([x,y])=>(y*w-x*h)/D; /* distance along and away from the diagonal */
  let band=[[0,0],[w,0],[w,h],[0,h]];
  band=clipHalf(clipHalf(band,p=>off(p)+T/2),p=>T/2-off(p));
  const before=u=>clipHalf(band,p=>u-along(p)), total=area(band);
  const share=Array.from({length:n},(_,i)=>i===0||i===n-1?END_SHARE:1), sum=share.reduce((a,b)=>a+b);
  const cuts=[0]; let done=0;
  for (let i=1;i<n;i++){
    done+=share[i-1];
    let lo=0, hi=D;
    for (let k=0;k<30;k++){ const m=(lo+hi)/2; if (area(before(m))<total*done/sum) lo=m; else hi=m; }
    cuts.push(lo);
  }
  cuts.push(D);
  return {band,cuts,along,off,T};
}
let slant=null;
function shapeSlant(){
  const el=$('padB'), r=el.getBoundingClientRect(), pads=[...el.children];
  if (!slanted()||!pads.length||!r.width){ pads.forEach(p=>p.style.clipPath=''); return; }
  slant=slantCuts(r.width,r.height,pads.length);
  pads.forEach((p,i)=>{
    const a=slant.cuts[i]+(i?1.5:0), b=slant.cuts[i+1]-(i<pads.length-1?1.5:0);
    const poly=clipHalf(clipHalf(slant.band,q=>slant.along(q)-a),q=>b-slant.along(q));
    p.style.clipPath='polygon('+poly.map(([x,y])=>`${x/r.width*100}% ${(1-y/r.height)*100}%`).join(',')+')';
  });
}
/* D: every colour in one stack on the right */
const padsFor=(side,k=controls)=>k==='D'?(side==='R'?LAYOUT[diff]:[]):k==='B'?SPLIT[diff][side]:k==='C'?SPLIT.C[diff][side]:LAYOUT[diff];

/* ---------- storage ---------- */
let dbp;
function db(){
  return dbp||=new Promise((ok,no)=>{
    const r=indexedDB.open('ihero',1);
    r.onupgradeneeded=()=>{r.result.createObjectStore('songs',{keyPath:'id'});r.result.createObjectStore('files');r.result.createObjectStore('assets',{keyPath:'id'})};
    r.onsuccess=()=>ok(r.result); r.onerror=()=>no(r.error);
  });
}
async function tx(stores,mode,fn){
  const d=await db();
  return new Promise((ok,no)=>{
    const t=d.transaction(stores,mode); const r=fn(t);
    t.oncomplete=()=>ok(r&&r.result); t.onerror=t.onabort=()=>no(t.error);
  });
}

/* ---------- import ---------- */
async function addSong(entries, fallbackName, meta){
  const by=new Map(entries.map(e=>[e.path.split('/').pop().toLowerCase(),e]));
  const chartName=by.has('notes.chart')?'notes.chart':by.has('notes.mid')?'notes.mid':null;
  if (!chartName) return false;
  const ini=meta||(by.has('song.ini')?parseIni(decodeText(await by.get('song.ini').data())):{});
  const chart=await by.get(chartName).data();
  const delay=(Number(ini.delay)||0)/1000;
  const charts=chartName==='notes.chart'?parseChart(decodeText(chart),delay):parseMidi(chart,delay);
  if (!Object.keys(charts).length) throw new Error('no guitar chart');
  const audio=[...by.keys()].filter(n=>AUDIO.test(n)&&!n.startsWith('preview'));
  if (!audio.length) throw new Error('no audio files');
  const files={};
  for (const n of audio) files[n]=await by.get(n).data();
  const art=['album.png','album.jpg','album.jpeg'].find(n=>by.has(n));
  const bg=['background.png','background.jpg','background.jpeg'].find(n=>by.has(n));
  const name=ini.name||fallbackName, artist=ini.artist||'';
  const song={id:(artist+'|'+name+'|'+(ini.charter||'')).toLowerCase(),name,artist,charter:ini.charter||'',
    charts,audio,art:art?new Blob([await by.get(art).data()]):null,hasBg:!!bg};
  if (bg) files.__bg=await by.get(bg).data();
  const vid=['video.mp4','video.webm','video.m4v','video.mov'].find(n=>by.has(n));
  if (vid){
    files.__video=new Blob([await by.get(vid).data()],{type:vid.endsWith('webm')?'video/webm':'video/mp4'});
    song.video=true; song.videoStart=(Number(ini.video_start_time)||0)/1000;
  }
  await tx(['songs','files'],'readwrite',t=>{t.objectStore('songs').put(song);t.objectStore('files').put(files,song.id)});
  return true;
}
async function importFiles(list){
  let added=0; const errors=[];
  const status=s=>$('status').textContent=s;
  const attempt=async(label,fn)=>{
    status('Importing '+label+'…');
    try{ if(await fn()) added++; }catch(e){ errors.push(label+': '+(e?.name==='QuotaExceededError'?'storage full':e?.message||e)); }
  };
  const groupDirs=entries=>{
    const m=new Map();
    for (const e of entries){ const d=e.path.slice(0,e.path.lastIndexOf('/')+1); (m.get(d)||m.set(d,[]).get(d)).push(e); }
    return [...m].filter(([,es])=>es.some(e=>/(^|\/)notes\.(chart|mid)$/i.test(e.path)));
  };
  const loose=[];
  for (const f of list){
    if (/\.sng$/i.test(f.name)) await attempt(f.name,async()=>{const s=await readSng(f);return addSong(s.files,f.name.replace(/\.sng$/i,''),s.meta)});
    else if (/\.zip$/i.test(f.name)){
      try{
        for (const [d,es] of groupDirs(await readZip(f))){
          const label=d.split('/').filter(Boolean).pop()||f.name.replace(/\.zip$/i,'');
          await attempt(label,()=>addSong(es,label));
        }
      }catch(e){errors.push(f.name+': '+e.message)}
    } else loose.push({path:f.webkitRelativePath||f.name,data:()=>f.arrayBuffer()});
  }
  for (const [d,es] of groupDirs(loose)){
    const label=d.split('/').filter(Boolean).pop()||'Song';
    await attempt(label,()=>addSong(es,label));
  }
  status(`Added ${added} song${added===1?'':'s'}`+(errors.length?` · ${errors.length} skipped`:''));
  if (errors.length) alert(errors.slice(0,8).join('\n'));
  else if (!added) alert('No songs found. A song needs notes.chart or notes.mid plus its audio.');
  navigator.storage?.persist?.();
  renderList();
}
for (const id of ['inFolder','inFiles']) $(id).onchange=e=>{const l=[...e.target.files];e.target.value='';importFiles(l)};

/* ---------- custom highways and backgrounds ---------- */
const KINDS={highway:'Highway',image:'Background picture',video:'Background video'};
const allAssets=()=>tx(['assets'],'readonly',t=>t.objectStore('assets').getAll()).catch(()=>[]);
async function addAssets(kind,list){
  for (const f of list){
    const ok=kind==='video'?/\.(mp4|m4v|mov|webm)$/i:/\.(png|jpe?g)$/i;
    if (!ok.test(f.name)){ alert(f.name+': use '+(kind==='video'?'an MP4 video':'a PNG or JPG picture')); continue; }
    try{
      const type=f.type||(kind==='video'?'video/mp4':'image/png');
      const blob=new Blob([await f.arrayBuffer()],{type});
      if (kind!=='video') (await createImageBitmap(blob)).close();
      const id=kind+':'+f.name;
      await tx(['assets'],'readwrite',t=>t.objectStore('assets').put({id,kind,name:f.name,blob}));
      store.set(kind==='highway'?'highway':'bg',id);
    }catch(e){ alert(f.name+': could not be saved'); }
  }
  navigator.storage?.persist?.();
  renderLooks();
}
async function renderLooks(){
  const assets=await allAssets();
  const fill=(sel,key,kinds,none)=>{
    const el=$(sel); el.textContent='';
    el.add(new Option(none,''));
    for (const a of assets) if(kinds.includes(a.kind)) el.add(new Option((a.kind==='video'?'Video: ':'')+a.name,a.id));
    el.value=store.get(key,''); if (el.selectedIndex<0){ el.value=''; store.set(key,''); }
    el.onchange=()=>store.set(key,el.value);
  };
  fill('selHighway','highway',['highway'],'Default highway');
  fill('selBg','bg',['image','video'],'Default stage');
  $('songFirst').checked=store.get('songFirst','1')==='1';
}
async function deleteAsset(key){
  const id=store.get(key,'');
  if (!id||!confirm('Delete '+id.slice(id.indexOf(':')+1)+'?')) return;
  await tx(['assets'],'readwrite',t=>t.objectStore('assets').delete(id)); store.set(key,''); renderLooks();
}
for (const [input,kind] of [['inHighway','highway'],['inImage','image'],['inVideo','video']])
  $(input).onchange=e=>{const l=[...e.target.files];e.target.value='';addAssets(kind,l)};
$('delHighway').onclick=()=>deleteAsset('highway'); $('delBg').onclick=()=>deleteAsset('bg');
$('songFirst').onchange=e=>store.set('songFirst',e.target.checked?'1':'0');
$('openLooks').onclick=()=>{renderLooks();show('looks')};
$('closeLooks').onclick=()=>show('settings');
$('openSettings').onclick=()=>{previewDiff=null;$('preview').hidden=true;show('settings')};
$('closeSettings').onclick=()=>{
  if (!G||!G.paused) return show('menu');
  show('game','pause'); if (snap()!==before) show('game','changed');
};
$('pauseSettings').onclick=()=>$('openSettings').click();
async function getAsset(key){
  const id=store.get(key,'');
  return id?tx(['assets'],'readonly',t=>t.objectStore('assets').get(id)).catch(()=>null):null;
}

/* ---------- menu ---------- */
let artUrls=[];
async function renderList(){
  const songs=await tx(['songs'],'readonly',t=>t.objectStore('songs').getAll()).catch(()=>[]);
  const byName=(a,b)=>a.name.trim().localeCompare(b.name.trim());
  /* by artist: songs with no artist go last, each artist's songs stay alphabetical */
  songs.sort(sortBy==='artist'?(a,b)=>(!a.artist-!b.artist)||a.artist.localeCompare(b.artist)||byName(a,b):byName);
  artUrls.forEach(URL.revokeObjectURL); artUrls=[];
  const list=$('list'); list.textContent='';
  if (!songs.length) list.innerHTML='<div class="empty">No songs yet. Open Settings to import some.</div>';
  let group=null;
  for (const s of songs){
    /* a header for each artist, or for each first letter (numbers and symbols go under #) */
    const first=s.name.trim().normalize('NFD').charAt(0).toUpperCase();
    const key=sortBy==='artist'?s.artist||'':/\p{L}/u.test(first)?first:'#';
    if (key!==group){
      group=key;
      const h=document.createElement('h2'); h.className='group'; h.textContent=key||'Unknown artist'; list.append(h);
    }
    const row=document.createElement('div'); row.className='song';
    let art;
    if (s.art){ art=document.createElement('img'); art.src=URL.createObjectURL(s.art); artUrls.push(art.src); }
    else { art=document.createElement('div'); art.className='noart'; }
    const info=document.createElement('div'); info.className='info';
    const n=document.createElement('div'); n.textContent=s.name;
    const sub=document.createElement('small');
    sub.textContent=[s.artist,s.charter&&'chart: '+s.charter,s.charts&&!s.charts[diff]&&'auto-made '+diff,s.video&&'video'].filter(Boolean).join(' · ');
    info.append(n,sub);
    const play=document.createElement('button'); play.textContent='Play'; play.onclick=()=>start(s);
    row.append(art,info,play);
    const del=document.createElement('button'); del.textContent='✕'; del.dataset.touchOnly='1';
    del.onclick=async()=>{ if(confirm('Delete "'+s.name+'"?')){
      await tx(['songs','files'],'readwrite',t=>{t.objectStore('songs').delete(s.id);t.objectStore('files').delete(s.id)}); renderList(); }};
    row.append(del);
    list.append(row);
  }
}
let sortBy=store.get('sort','name');
function renderSort(){
  for (const [id,k] of [['sortName','name'],['sortArtist','artist']]){
    $(id).className=k===sortBy?'sel':'';
    $(id).onclick=()=>{sortBy=k;store.set('sort',k);renderSort();renderList()};
  }
}
function renderControls(){
  for (const k of ['A','B','C','D']){
    const b=$('ctl'+k); b.className=k===controls?'sel':'';
    b.onclick=()=>{controls=k;store.set('controls',k);renderControls();showPreview()};
  }
}
let fpsShow=store.get('fpsShow','0')==='1';
const FX={press:'Button glow',notes:'Note glow',ring:'Target glow',flame:'Hit flames',burst:'Hit sparks',storm:'Star power lightning',bar:'Power bar lightning'};
const fx={}; for (const k in FX) fx[k]=store.get('fx_'+k,'1')==='1';
const glow=(k,n)=>fx[k]?n:0;
function renderPerf(){
  const s=$('fpsShow'); s.textContent=fpsShow?'On':'Off'; s.className=fpsShow?'sel':'';
  s.onclick=()=>{fpsShow=!fpsShow;store.set('fpsShow',fpsShow?'1':'0');renderPerf()};
  $('fps').style.display=fpsShow?'block':'none';
  const el=$('effects');
  if (!el.children.length) for (const k in FX){
    const b=document.createElement('button'); b.textContent=FX[k];
    b.onclick=()=>{fx[k]=!fx[k];store.set('fx_'+k,fx[k]?'1':'0');renderPerf()};
    el.append(b);
  }
  Object.keys(FX).forEach((k,i)=>el.children[i].className=fx[k]?'sel':'');
  document.body.classList.toggle('noglow',!fx.press);
}
function renderModes(){
  $('modes').textContent='';
  for (const k in MODES){
    const b=document.createElement('button');
    b.textContent=MODES[k]; b.className=k===mode?'sel':'';
    b.onclick=()=>{mode=k;store.set('mode',k);renderModes()};
    $('modes').append(b);
  }
}
function renderLayout(){
  $('layouts').textContent='';
  for (const [k,label] of [['landscape','Landscape'],['portrait','Portrait']]){
    const b=document.createElement('button');
    b.textContent=label; b.className=k===layout?'sel':'';
    b.onclick=()=>{layout=k;store.set('layout',k);renderLayout()};
    $('layouts').append(b);
  }
  document.body.classList.toggle('portrait',layout==='portrait');
  $('rotateText').textContent=layout==='portrait'?'Turn your iPhone upright ↻':'Turn your iPhone sideways ↻';
  renderPadless();
}
function renderPadless(){
  $('preview').hidden=true;
  for (const [id,v] of [['padlessOff',false],['padlessOn',true]]){
    $(id).className=v===padless?'sel':'';
    $(id).onclick=()=>{padless=v;store.set('padless',v?'1':'0');renderPadless()};
  }
  document.body.classList.toggle('padless',padless);
  document.body.classList.toggle('slant',pstyle==='B'&&!padless);
  $('padlessHint').style.display=padless?'':'none';
  $('styleRow').style.display=!padless&&layout==='portrait'?'':'none';
  $('ctlRow').style.display=!padless&&layout==='landscape'?'':'none'; /* A B C only apply to the side buttons */
}
function renderStyle(){
  for (const k of ['A','B']){
    const b=$('style'+k); b.className=k===pstyle?'sel':'';
    b.onclick=()=>{pstyle=k;store.set('pstyle',k);renderStyle();showPreview()};
  }
  document.body.classList.toggle('slant',pstyle==='B'&&!padless);
}
function renderDiffs(){
  for (const box of ['diffs','pauseDiffs']){
  $(box).textContent='';
  for (const d of DIFFS){
    const b=document.createElement('button');
    b.textContent=d[0].toUpperCase()+d.slice(1);
    const dots=document.createElement('i');
    for (const l of LAYOUT[d]){ const u=document.createElement('u'); u.style.background=COLORS[l]; dots.append(u); }
    b.append(dots);
    b.className=d===diff?'sel':'';
    b.onclick=()=>{diff=d;store.set('diff',d);renderDiffs();renderList()};
    $(box).append(b);
  }
  }
}
const SPEED_DEFAULT=1.2;
let speed;
function setSpeed(v){
  speed=Number(v)||SPEED_DEFAULT; store.set('speed',speed);
  for (const el of document.querySelectorAll('.speed')) el.value=speed;
  for (const el of document.querySelectorAll('.speedVal')) el.textContent=speed.toFixed(1)+'×';
}
for (const el of document.querySelectorAll('.speed')) el.oninput=()=>setSpeed(el.value);
for (const el of document.querySelectorAll('.speedReset')) el.onclick=()=>setSpeed(SPEED_DEFAULT);
setSpeed(store.get('speed',SPEED_DEFAULT));

/* ---------- layout pictures, drawn from the same numbers as the real buttons ---------- */
const poly=(pts,fill)=>`<polygon points="${pts.map(p=>p.join(',')).join(' ')}" fill="${fill}" stroke="#000" stroke-width="2"/>`;
const box=(x,y,w,h,fill)=>poly([[x,y],[x+w,y],[x+w,y+h],[x,y+h]],fill);
function layoutSvg(k){
  const lanes=LAYOUT[diff], n=lanes.length, tall=layout==='portrait';
  const W=tall?390:844, H=tall?844:390;
  let s=box(0,0,W,H,'#000');
  if (!tall){
    s+=poly([[352,16],[492,16],[650,390],[194,390]],'#24242c');
    for (const [side,x] of [['L',8],['R',705]]){
      const list=padsFor(side,k), h=374/list.length;
      list.forEach((l,i)=>s+=box(x,8+i*h,131,h-3,COLORS[l]));
    }
  } else if (k==='A'){
    s+=poly([[98,80],[292,80],[385,720],[5,720]],'#24242c');
    const w=382/n;
    lanes.forEach((l,i)=>s+=box(4+i*w,736,w-3,100,COLORS[l]));
  } else {
    const h=203, cut=slantCuts(W,h,n), flip=([x,y])=>[x,H-y];
    s+=poly([[98,0],[292,0],[385,610],[5,610]],'#24242c');
    lanes.forEach((l,i)=>{
      const p=clipHalf(clipHalf(cut.band,q=>cut.along(q)-cut.cuts[i]),q=>cut.cuts[i+1]-cut.along(q));
      s+=poly(p.map(flip),COLORS[l]);
    });
  }
  return `<svg viewBox="0 0 ${W} ${H}" aria-hidden="true">${s}</svg>`;
}
let previewDiff=null; /* only changes the pictures, not the game */
function showPreview(){
  const chosen=diff; diff=previewDiff||chosen;
  const chips=$('previewDiffs'); chips.textContent='';
  for (const d of DIFFS){
    const b=document.createElement('button'); b.textContent=d[0].toUpperCase()+d.slice(1); b.className=d===diff?'sel':'';
    b.onclick=()=>{previewDiff=d;showPreview()}; chips.append(b);
  }
  const tall=layout==='portrait', grid=$('previewGrid'); grid.textContent='';
  for (const k of tall?['A','B']:['A','B','C','D']){
    const b=document.createElement('button'); b.innerHTML=layoutSvg(k)+'Layout '+k;
    b.className=k===(tall?pstyle:controls)?'sel':'';
    b.onclick=()=>$((tall?'style':'ctl')+k).click();
    grid.append(b);
  }
  $('previewNote').textContent=!tall&&diff==='easy'?'On Easy, layouts A, B and C are the same. Pick a harder level to compare.':'';
  diff=chosen;
  $('preview').hidden=false;
}
$('offset').value=store.get('offset','0');
$('offsetVal').textContent=$('offset').value+' ms';
$('offset').oninput=e=>{store.set('offset',e.target.value);$('offsetVal').textContent=e.target.value+' ms'};

function show(...ids){ document.body.classList.toggle('playing',ids.includes('game')); for (const s of document.querySelectorAll('.screen')) s.classList.toggle('on',ids.includes(s.id)); }

/* ---------- audio ---------- */
let ctx, G=null, loadToken=0;
/* Decode stems one at a time and sum them, to keep iPhone memory low */
async function loadAudio(files,names){
  const dec=new OfflineAudioContext(2,1,32000);
  const lower=names.map(n=>n.toLowerCase());
  const stems=lower.some(n=>!/^(song|guitar)\./.test(n)&&!n.startsWith('crowd'));
  const mix={back:null,lead:null};
  for (const n of names){
    if (/^crowd\./i.test(n)) continue;
    $('loadText').textContent='Loading audio: '+n;
    let b;
    try{ b=await dec.decodeAudioData(files[n].slice(0)); }
    catch{ throw new Error('Could not decode '+n+'. Update to iOS 18.4 or newer.'); }
    const key=/^guitar\./i.test(n)&&(stems||lower.some(x=>x.startsWith('song.')))?'lead':'back';
    let m=mix[key];
    if (!m){ mix[key]=b; continue; }
    if (b.length>m.length){ [m,b]=[b,m]; mix[key]=m; }
    for (let c=0;c<m.numberOfChannels;c++){
      const to=m.getChannelData(c), from=b.getChannelData(Math.min(c,b.numberOfChannels-1));
      for (let i=0;i<from.length;i++) to[i]+=from[i];
    }
  }
  return mix;
}
function playFrom(pos){
  const at=ctx.currentTime+0.08;
  G.sources=[]; G.gains={};
  for (const key of ['back','lead']){
    const b=G.mix[key]; if(!b) continue;
    const s=ctx.createBufferSource(), g=ctx.createGain();
    s.buffer=b; s.connect(g).connect(ctx.destination);
    if (pos<0) s.start(at-pos,0); else if (pos<b.duration) s.start(at,pos);
    G.sources.push(s); G.gains[key]=g;
  }
  G.t0=at-pos;
}
function stopAudio(){ for (const s of G?.sources||[]) try{s.stop()}catch{} }
function now(){ return ctx.currentTime-G.t0-(ctx.outputLatency||0)-Number($('offset').value)/1000; }
function guitarVol(v){ const g=G.gains.lead; if(g) g.gain.value=v; }

/* ---------- video background ---------- */
const vid=$('bgVideo'); let vidUrl=null;
function clearVideo(){
  vid.pause(); vid.removeAttribute('src'); vid.load(); vid.style.display='none';
  if (vidUrl) URL.revokeObjectURL(vidUrl); vidUrl=null;
}
function setVideo(blob){
  vidUrl=URL.createObjectURL(blob); vid.muted=true; vid.src=vidUrl; vid.load();
  /* a format the phone can't play falls back to the drawn stage */
  vid.onerror=()=>{ if(G&&vidUrl){ G.video=false; vid.style.display='none'; resize(); $('status').textContent='This video format is not supported'; } };
}
/* keep the muted video locked to the song clock */
function syncVideo(t){
  if (!G.video || vid.readyState<1) return;
  if (G.loop && vid.duration){ /* menu video: repeats for the whole song */
    const want=Math.max(0,t)%vid.duration;
    vid.style.display='block';
    if (Math.abs(vid.currentTime-want)>0.4 && !vid.seeking) vid.currentTime=want;
    if (vid.paused) vid.play().catch(()=>{});
    return;
  }
  const want=t+(G.song.videoStart||0);
  if (want<0 || want>=vid.duration){ vid.style.display=want<0?'none':'block'; if(!vid.paused) vid.pause(); return; }
  vid.style.display='block';
  if (Math.abs(vid.currentTime-want)>0.25 && !vid.seeking) vid.currentTime=want;
  if (vid.paused) vid.play().catch(()=>{});
}

/* ---------- game ---------- */
const WINDOW=0.14;
/* holding: keep the same button(s) down and repeats of that note or chord hit by themselves */
function slideRepeats(t){
  for (let i=G.head;i<G.notes.length&&G.notes[i].t<=t;i++){
    const n=G.notes[i], p=G.notes[i-1];
    if (mode==='tap'||n.state) continue;
    const open=n.lanes[0]===7;
    if (mode==='slide'&&(G.chain!==p||open||String(n.lanes)!==String(p?.lanes))) continue;
    if (!(open?G.held.some(Boolean):n.lanes.every(l=>G.held[l]>0))) continue;
    if (!open) for (const l of n.lanes) G.autoAt[l]=t;
    complete(n,t);
  }
}
let wake;
async function ensureAudio(){
  await Promise.race([ctx.resume().catch(()=>{}),new Promise(ok=>setTimeout(ok,300))]);
  if (ctx.state==='running') return;
  show('loading'); $('loadText').textContent='Tap the screen to turn the sound on';
  await new Promise(ok=>{
    const go=()=>ctx.resume().then(()=>{ removeEventListener('touchend',go); removeEventListener('click',go); ok(); });
    addEventListener('touchend',go); addEventListener('click',go);
  });
}
async function start(song){
  /* must happen inside the tap for iOS to allow sound */
  if (navigator.audioSession) navigator.audioSession.type='playback';
  ctx||=new AudioContext();
  ctx.resume();
  const token=++loadToken;
  stopAudio(); clearVideo(); G=null;
  show('loading'); $('loadText').textContent='Loading…';
  try{
    let mix, charts=song.charts, bg=null, video=null;
    {
      const files=await tx(['files'],'readonly',t=>t.objectStore('files').get(song.id));
      mix=await loadAudio(files,song.audio);
      video=files.__video||null;
      if (files.__bg) bg=await createImageBitmap(new Blob([files.__bg])).catch(()=>null);
    }
    /* the song's own art wins only if that option is ticked or nothing custom is chosen */
    const custom=await getAsset('bg'), songFirst=store.get('songFirst','1')==='1';
    let loop=false;
    if (custom && !(songFirst && (bg||video))){
      bg=null; video=null;
      if (custom.kind==='video'){ video=custom.blob; loop=true; }
      else bg=await createImageBitmap(custom.blob).catch(()=>null);
    }
    const hw=await getAsset('highway');
    const highway=hw?await createImageBitmap(hw.blob).catch(()=>null):null;
    if (token!==loadToken) return;
    const {notes}=fitChart(charts,diff);
    if (!notes.length) throw new Error('This chart has no notes.');
    const length=Math.max(...Object.values(mix).filter(Boolean).map(b=>b.duration));
    const phrases={};
    for (const n of notes) if(n.sp>=0) phrases[n.sp]=(phrases[n.sp]||0)+1;
    G={diff,song,mix,bg,video:!!video,loop,highway,length,phrases,totals:{...phrases},notes:notes.map(n=>({...n,state:0,got:new Set()})),
      fx:[],zap:9,head:0,score:0,streak:0,best:0,hit:0,meter:0,spOn:false,sustains:[],flash:[0,0,0,0,0],
      base:notes.reduce((a,n)=>a+50*n.lanes.length,0),held:[0,0,0,0,0],tapAt:[-9,-9,-9,-9,-9],chain:null,autoAt:[-9,-9,-9,-9,-9],paused:false};
    await ensureAudio();
    if (token!==loadToken) return;
    if (video) setVideo(video);
    buildPads(); show('game'); resize();
    playFrom(-2);
    if (padless && !activePad()) toast('Controller mode: press a button on your controller');
    navigator.wakeLock?.request('screen').then(w=>wake=w).catch(()=>{});
    requestAnimationFrame(frame);
  }catch(e){ alert(e.message||e); show('menu'); }
}
const mult=()=>Math.min(4,1+Math.floor(G.streak/10))*(G.spOn?2:1);
function breakStreak(){ G.streak=0; guitarVol(0); }
function complete(n,t){
  n.state=1; G.chain=n; G.streak++; G.hit++; G.best=Math.max(G.best,G.streak);
  G.score+=50*n.lanes.length*mult(); guitarVol(1);
  for (const l of n.lanes) for (const i of l===7?[0,1,2,3,4].slice(0,LAYOUT[diff].length):[l]){
    G.flash[i]=1;
    G.fx.push({lane:i,age:0,sparks:Array.from({length:12},()=>({vx:(Math.random()-.5)*3.2,vy:1.5+Math.random()*3}))});
  }
  if (n.end) G.sustains.push(n);
  if (n.sp>=0 && G.phrases[n.sp]>0){
    const done=--G.phrases[n.sp]===0;
    if (liveBar) G.meter=Math.min(1,G.meter+0.25/G.totals[n.sp]);
    else if (done) G.meter=Math.min(1,G.meter+0.25);
  }
}
/* lanes pressed by one finger act together: extras never count as a miss */
function press(lanes,penalize=true){
  if (!G||G.paused) return;
  lanes=[].concat(lanes);
  const t=now(); let used=false;
  for (const l of lanes){ G.held[l]++; G.tapAt[l]=t; }
  for (const lane of lanes){
    for (let i=G.head;i<G.notes.length;i++){
      const n=G.notes[i];
      if (n.t-t>WINDOW) break;
      if (n.state||Math.abs(n.t-t)>WINDOW) continue;
      if (n.lanes[0]!==7){
        if (!n.lanes.includes(lane)) continue;
        n.got.add(lane); used=true;
        if (!n.lanes.every(l=>n.got.has(l)||G.held[l]>0||t-G.tapAt[l]<WINDOW)) break;
      }
      used=true; complete(n,t); break;
    }
  }
  if (!used && penalize && mode!=='hold' && t>0 && !lanes.some(l=>t-G.autoAt[l]<WINDOW)) breakStreak(); /* stray tap */
}
function release(lane){
  if (!G) return;
  G.held[lane]=Math.max(0,G.held[lane]-1);
  if (!G.held[lane]&&G.chain?.lanes.includes(lane)) G.chain=null; /* lifting ends the slide */
}

/* ---------- touch pads ---------- */
const touches=new Map();
function buildPads(){
  touches.clear();
  for (const side of ['L','R','B']){
    const el=$('pad'+side); el.textContent='';
    if (padless || (side==='B')!==(layout==='portrait')) continue;
    for (const lane of side==='B'?LAYOUT[diff]:padsFor(side)){
      const p=document.createElement('div'); p.className='pad'; p.dataset.lane=lane; p.style.setProperty('--c',COLORS[lane]);
      el.append(p);
    }
  }
}
/* A finger on or near the line between two buttons presses both.
   Buttons already held get extra room so a wobbling thumb doesn't drop them. */
function lanesAt(x,y,prev){
  const found=[];
  if (slanted()){
    const r=$('padB').getBoundingClientRect(), pt=[x-r.left,r.bottom-y];
    if (!slant || y<r.top-10) return found;
    const u=slant.along(pt), cuts=slant.cuts;
    if (Math.abs(slant.off(pt))>slant.T/2+28) return found;
    const size=(cuts.at(-2)-cuts[1])/(cuts.length-3);
    [...$('padB').children].forEach((el,i)=>{
      const slop=size*(prev?.some(h=>h.p===el)?0.28:0.14); /* the line between two presses both */
      if (u>=cuts[i]-slop && u<=cuts[i+1]+slop) found.push({p:el,lane:+el.dataset.lane});
    });
    return found;
  }
  for (const p of document.querySelectorAll('.pad')){
    const r=p.getBoundingClientRect(), lane=+p.dataset.lane, side=p.parentElement.id;
    const held=prev?.some(h=>h.p===p);
    if (side==='padB'){ /* a row: the line between two buttons presses both */
      const slop=r.width*(held?0.28:0.14);
      if (x>=r.left-slop && x<=r.right+slop && y>=r.top-30) found.push({p,lane});
      continue;
    }
    if (x<r.left-24||x>r.right+24) continue;
    const slop=r.height*(held?0.4:0.26);
    if (y>=r.top-slop && y<=r.bottom+slop) found.push({p,lane});
  }
  return found;
}
function move(id,x,y,isStart){
  const prev=touches.get(id)||[], next=lanesAt(x,y,prev);
  const added=next.filter(n=>!prev.some(h=>h.p===n.p)), gone=prev.filter(h=>!next.some(n=>n.p===h.p));
  touches.set(id,next);
  for (const h of gone) release(h.lane);
  if (added.length) press(added.map(n=>n.lane),isStart);
  paintPads();
}
function paintPads(){
  const on=new Set([...touches.values()].flat().map(h=>h.p));
  document.querySelectorAll('.pad').forEach(p=>p.classList.toggle('down',on.has(p)));
}
const game=$('game');
for (const type of ['touchstart','touchmove']) game.addEventListener(type,e=>{
  if (e.target.id==='pauseBtn') return;
  e.preventDefault();
  for (const t of e.changedTouches) if (e.type!=='touchstart'||!tapBar(t.clientX,t.clientY)) move(t.identifier,t.clientX,t.clientY,e.type==='touchstart');
},{passive:false});
for (const type of ['touchend','touchcancel']) game.addEventListener(type,e=>{
  for (const t of e.changedTouches){
    for (const h of touches.get(t.identifier)||[]) release(h.lane);
    touches.delete(t.identifier);
  }
  paintPads();
});
/* star power: tap the bar once it is full */
const ready=()=>!!G&&!G.spOn&&G.meter>=0.999;
function activate(){ if(ready()&&!G.paused){ G.spOn=true; G.zap=0; } }
function tapBar(x,y){
  const b=V.bar;
  if (!b||!ready()||x<b.x0-24||x>b.x1+24||y<b.y0-20||y>b.y1+20) return false;
  activate(); return true;
}
game.addEventListener('mousedown',e=>tapBar(e.clientX,e.clientY));
const KEYS={a:0,s:1,d:2,f:3,g:4};
addEventListener('keydown',e=>{ if(e.repeat||!G) return; if(e.key in KEYS) press(KEYS[e.key]); if(e.key===' ') activate(); });
addEventListener('keyup',e=>{ if(e.key in KEYS) release(KEYS[e.key]); });

/* ---------- Bluetooth controller (DualSense) ---------- */
const BTN=['✕','○','□','△','L1','R1','L2','R2','Create','Options','L3','R3','D-pad up','D-pad down','D-pad left','D-pad right','PS','Touchpad'];
const TARGETS=['Green','Red','Yellow','Blue','Orange','Star power','Pause'];
const DEFAULT_MAP=[6,4,5,7,0,3,9]; /* L2 L1 R1 R2 ✕, star power on △, pause on Options (start) */
let map=DEFAULT_MAP.slice();
try{ const m=JSON.parse(store.get('padmap','')); if(Array.isArray(m)&&(m.length===6||m.length===7)) map=m.length===6?[...m,9]:m; /* maps saved before pause was mappable */ }catch{}
let waiting=-1, wasDown=null, padHeld=new Map(), padId=null;
function renderMap(){
  const el=$('mapList'); el.textContent='';
  TARGETS.forEach((name,i)=>{
    const b=document.createElement('button'); b.className='map'+(waiting===i?' sel':'');
    const dot=document.createElement('u'); dot.style.background=COLORS[i]||'#fff';
    const label=document.createElement('span'); label.textContent=name;
    const val=document.createElement('em'); val.textContent=waiting===i?'Press a button…':BTN[map[i]]||'Button '+map[i];
    b.append(dot,label,val); b.onclick=()=>{waiting=waiting===i?-1:i;renderMap()};
    el.append(b);
  });
}
function assign(button){
  const other=map.indexOf(button);
  if (other>=0) map[other]=map[waiting]; /* swap, so two colours never share a button */
  map[waiting]=button; waiting=-1; store.set('padmap',JSON.stringify(map)); renderMap();
}

let toastTimer;
function toast(msg){
  const el=$('toast'); el.textContent=msg; el.classList.add('on');
  clearTimeout(toastTimer); toastTimer=setTimeout(()=>el.classList.remove('on'),2500);
}
const pads=()=>{ try{ return [...(navigator.getGamepads?.()||[])].filter(p=>p&&p.connected!==false) }catch{ return [] } };
const activePad=()=>{ const all=pads(); return all.find(p=>p.mapping==='standard')||all[0]||null; };
function releasePad(){
  for (const h of padHeld.values()) if (h.game===G && !G.paused) release(h.lane);
  padHeld.clear();
}
function watchConnection(gp){
  const id=gp?gp.id:null;
  if (id===padId) return;
  if (id){ toast('🎮 Controller connected'); }
  else { toast('Controller disconnected'); releasePad(); clearFocus(); pause(); }
  padId=id; wasDown=null; /* the press that wakes the controller shouldn't click anything */
}
addEventListener('gamepadconnected',()=>watchConnection(activePad()));
addEventListener('gamepaddisconnected',()=>watchConnection(activePad()));

/* ----- menu navigation ----- */
let focusEl=null, focusAt=0, navScope=null, held={dir:null,next:0}, lastPoll=0;
function scope(){
  if (getComputedStyle($('rotate')).display!=='none') return $('rotate');
  for (const id of ['loading','changed','pause','results','find','controller','looks','settings','menu']) if ($(id).classList.contains('on')) return $(id);
  return null; /* playing */
}
/* delete buttons are left to touch: their confirm box can't be answered with a controller */
const focusables=root=>[...root.querySelectorAll('button,summary,a.btn,label.btn,select,input[type=range],input[type=checkbox]')]
  .filter(el=>el.getClientRects().length&&!el.disabled&&!el.dataset.touchOnly&&el.id!=='delHighway'&&el.id!=='delBg');
function clearFocus(){ focusEl?.classList.remove('gpfocus'); focusEl=null; navScope=null; }
function setFocus(el,root){
  focusEl?.classList.remove('gpfocus'); focusEl=el;
  if (!el) return;
  el.classList.add('gpfocus'); focusAt=focusables(root).indexOf(el);
  el.scrollIntoView({behavior:'smooth',block:'nearest'});
}
/* keep a highlight on screen as screens change and lists redraw */
function keepFocus(root){
  const list=focusables(root);
  if (root!==navScope){ navScope=root; setFocus(list[0],root); }
  else if (!focusEl||!list.includes(focusEl)) setFocus(list[Math.min(Math.max(focusAt,0),list.length-1)],root);
}
function navigate(dir,root){
  if (focusEl?.type==='range' && (dir==='left'||dir==='right')){
    dir==='left'?focusEl.stepDown():focusEl.stepUp(); focusEl.dispatchEvent(new Event('input')); return;
  }
  const from=focusEl.getBoundingClientRect(), vertical=dir==='up'||dir==='down', sign=dir==='up'||dir==='left'?-1:1;
  const mid=r=>[r.left+r.width/2,r.top+r.height/2];
  let best=null, bestScore=1e9;
  for (const el of focusables(root)){
    if (el===focusEl) continue;
    const r=el.getBoundingClientRect(), [x,y]=mid(r), [fx,fy]=mid(from);
    const ahead=sign*(vertical?y-fy:x-fx), aside=Math.abs(vertical?x-fx:y-fy);
    if (ahead<=4 || (!vertical && aside>Math.max(from.height,r.height)*0.7)) continue;
    const score=ahead+(vertical?aside*0.3:aside*2);
    if (score<bestScore){ bestScore=score; best=el; }
  }
  if (best) setFocus(best,root);
}
function select(){
  const el=focusEl; if (!el) return;
  if (el.matches('label.btn')) toast('Tap the screen to pick files');
  else if (el.tagName==='SELECT'){ el.selectedIndex=(el.selectedIndex+1)%el.options.length; el.dispatchEvent(new Event('change')); }
  else if (el.type!=='range') el.click();
}
const BACK={settings:'closeSettings',controller:'closeController',looks:'closeLooks',pause:'resume',changed:'chResume',find:'closeFind',results:'back',rotate:'rotateQuit'};
function menuButton(i,root){
  if (i===0) select();
  else if (i===1){ if (BACK[root.id]) $(BACK[root.id]).click(); }
  else if (root.id==='menu'){
    if (i===2) $(sortBy==='name'?'sortArtist':'sortName').click();
    if (i===3) $('openSettings').click();
    if (i===4||i===5){
      const k=Math.min(3,Math.max(0,DIFFS.indexOf(diff)+(i===4?-1:1)));
      $('diffs').children[k].click();
    }
  }
}
function sticks(gp,root,time,dt){
  const ax=i=>Math.abs(gp.axes[i]||0)>0.2?gp.axes[i]:0, b=i=>gp.buttons[i]?.pressed;
  const x=ax(0), y=ax(1);
  let dir=b(12)?'up':b(13)?'down':b(14)?'left':b(15)?'right':null;
  if (!dir && (x||y)) dir=Math.abs(x)>Math.abs(y)?(x<0?'left':'right'):(y<0?'up':'down');
  if (dir!==held.dir){ held={dir,next:time+380}; if (dir) navigate(dir,root); }
  else if (dir && time>=held.next){ held.next=time+170; navigate(dir,root); }
  const scroll=ax(3); /* right stick */
  if (scroll) (root.id==='menu'?$('list'):root).scrollBy(0,scroll*900*dt);
}

function pollPad(time=0){
  requestAnimationFrame(pollPad);
  if (document.hidden) return;
  const dt=Math.min(0.05,(time-lastPoll)/1000||0.016); lastPoll=time;
  const gp=activePad(); watchConnection(gp);
  const status=gp?'Connected: '+gp.id:'No controller yet. Pair it in iPhone Bluetooth settings, then press any button on it.';
  if (!gp){ if ($('padStatus').textContent!==status) $('padStatus').textContent=status; return; }
  const down=gp.buttons.map(b=>b.pressed);
  const pressed=down.map((d,i)=>d?BTN[i]||'Button '+i:'').filter(Boolean).join(', ');
  const readout=status+' · Pressing: '+(pressed||'nothing');
  if ($('padStatus').textContent!==readout) $('padStatus').textContent=readout;
  if (!wasDown){ wasDown=down; return; }
  const lanes=[];
  for (let i=0;i<down.length;i++){
    if (down[i]===!!wasDown[i]) continue;
    if (!down[i]){ /* let go */
      const h=padHeld.get(i); padHeld.delete(i);
      if (h && h.game===G && !G.paused) release(h.lane);
      continue;
    }
    const root=scope();
    if (waiting>=0 && root===$('controller')) assign(i);
    /* on the pause screen, menu buttons and the D-pad keep their menu jobs */
    else if (i===map[6] && root===$('pause') && i>5 && (i<12||i>15)) $('resume').click();
    else if (!root){
      const t=map.indexOf(i);
      if (t===6) pause();
      else if (t===5) activate();
      else if (G && t>=0 && t<LAYOUT[diff].length && !G.paused){ lanes.push(t); padHeld.set(i,{lane:t,game:G}); }
    }
    else if (i<=5){ keepFocus(root); menuButton(i,root); }
  }
  wasDown=down;
  if (lanes.length) press(lanes); /* buttons hit together count as one chord */
  const root=scope();
  if (root){ keepFocus(root); sticks(gp,root,time,dt); } else clearFocus();
}
addEventListener('touchstart',clearFocus,{passive:true});
document.addEventListener('visibilitychange',()=>{ releasePad(); wasDown=null; held={dir:null,next:0}; });
$('openController').onclick=()=>{waiting=-1;renderMap();show('controller')};
$('closeController').onclick=()=>{waiting=-1;show('settings')};
$('resetMap').onclick=()=>{map=DEFAULT_MAP.slice();waiting=-1;store.set('padmap',JSON.stringify(map));renderMap()};
requestAnimationFrame(pollPad);

/* ---------- pause / end ---------- */
function pause(){
  if (!G||G.paused||!$('game').classList.contains('on')) return;
  before=snap(); G.pos=ctx.currentTime-G.t0; G.paused=true; stopAudio(); vid.pause();
  G.held=[0,0,0,0,0]; G.chain=null; padHeld.clear(); touches.clear(); paintPads();
  show('game','pause');
}
$('pauseBtn').onclick=pause;
document.addEventListener('visibilitychange',()=>{ if(document.hidden) pause(); });
let before='';
const snap=()=>['diff','speed','controls','mode','layout','pstyle','padless','offset','highway','bg','songFirst','padmap','fpsShow','liveBar',...Object.keys(FX).map(k=>'fx_'+k)].map(k=>store.get(k,'')).join('|');
async function resumeGame(){
  const game=G; diff=G.diff; store.set('diff',diff); renderDiffs(); await ensureAudio();
  if (G!==game||!G.paused) return;
  show('game'); G.paused=false; buildPads(); resize();
  playFrom(G.pos); requestAnimationFrame(frame);
}
$('resume').onclick=()=>snap()!==before?show('game','changed'):resumeGame();
$('chResume').onclick=resumeGame;
$('chRestart').onclick=()=>start(G.song);
const quit=()=>{ loadToken++; stopAudio(); clearVideo(); G=null; wake?.release(); show('menu'); renderList(); };
$('quit').onclick=quit; $('back').onclick=quit; $('rotateQuit').onclick=quit;
$('restart').onclick=$('again').onclick=()=>start(G.song);
const stars=()=>{const r=G.score/G.base; return [0.1,0.5,1.2,2,2.8].filter(x=>r>=x).length};
function finish(){
  G.paused=true; stopAudio(); vid.pause();
  $('resText').innerHTML=`<div class="big">${'★'.repeat(stars())}${'☆'.repeat(5-stars())}</div>
    <div class="big">${Math.round(G.score)}</div>
    <div>${G.hit} / ${G.notes.length} notes (${Math.round(100*G.hit/G.notes.length)}%) · best streak ${G.best}</div>`;
  show('game','results');
}

/* ---------- drawing ---------- */
const cv=$('stage'), c=cv.getContext('2d');
let W=0,H=0,V={},backdrop,last=0;
function resize(){
  shapeSlant();
  const dpr=Math.min(devicePixelRatio||1,2);
  W=$('game').clientWidth||innerWidth; H=$('game').clientHeight||innerHeight; cv.width=W*dpr; cv.height=H*dpr; c.setTransform(dpr,0,0,dpr,0,0);
  const cs=getComputedStyle($('safe')), safe=k=>parseFloat(cs['padding'+k])||0;
  if (padless && layout==='portrait'){
    /* score and streak on top, the neck fills everything down to the power bar at the very bottom */
    const safeTop=Math.max(6,safe('Top')), half=(W-10)/2, barY=H-Math.max(10,safe('Bottom'))-18;
    const hitY=barY-half*0.16*0.42-22, top=safeTop+HUD_H+8;
    V={cx:W/2,hitY,half,top,safeTop,stretch:(hitY-top)/(Math.min(W*0.45,H*0.3)*1.9),k:1,barY,
      horizon:(top-hitY/2)*2,left:0,right:W,n:LAYOUT[diff].length};
  } else if (padless){
    const left=Math.max(8,safe('Left')), right=W-Math.max(8,safe('Right'));
    const hitY=H*0.86, top=H*0.04, half=Math.min((right-left)*0.32,H*0.7);
    V={cx:W/2,hitY,half,top,horizon:(top-0.25*hitY)/0.75,left,right,n:5};
  } else if (layout==='portrait'){
    /* HUD on top, highway in the middle, buttons below. The neck keeps the landscape proportions so notes don't look rushed */
    const btnTop=G?$('padB').getBoundingClientRect().top:H*0.8, safeTop=Math.max(6,$('pauseBtn').offsetTop-22);
    const half=(W-10)/2, cx=W/2;
    const barY=btnTop-BAR_H, hitY=barY-24, B=pstyle==='B'; /* the power bar is the seam between the highway and the buttons */
    const top=B?4:safeTop+HUD_H+8; /* layout B has no top bar, so the neck reaches the top */
    const stretch=(hitY-top)/(Math.min(W*0.45,H*0.3)*1.9); /* a longer neck shows more time, so notes don't speed up */
    const k=1; /* gentle slant: the far end is half as wide as the near end */
    V={cx,hitY,half,top,safeTop,stretch,k,barY,horizon:(top-hitY/(1+k))/(1-1/(1+k)),left:0,right:W,n:LAYOUT[diff].length};
  } else {
    const inner=!G?W*0.15:$('padL').children.length?$('padL').getBoundingClientRect().right:Math.max(8,safe('Left'));
    const right=G?$('padR').getBoundingClientRect().left:W*0.85;
    const cx=controls==='D'?(inner+right)/2:W/2, hitY=H*0.86, top=H*0.04;
    const half=Math.min((right-inner)*0.36,H*0.66);
    V={cx,hitY,half,top,horizon:(top-0.25*hitY)/0.75,left:inner,right,n:5};
  }
  backdrop=makeBackdrop(dpr);
}
addEventListener('resize',()=>{ if(G) resize(); });
function makeBackdrop(dpr){
  const b=document.createElement('canvas'); b.width=W*dpr; b.height=H*dpr;
  const g=b.getContext('2d'); g.scale(dpr,dpr);
  g.fillStyle='#000'; g.fillRect(0,0,W,H);
  if (G?.video){ g.clearRect(0,0,W,H); g.fillStyle='#0005'; g.fillRect(0,0,W,H); return b; }
  if (G?.bg){ const s=Math.max(W/G.bg.width,H/G.bg.height); g.globalAlpha=.45; g.drawImage(G.bg,(W-G.bg.width*s)/2,(H-G.bg.height*s)/2,G.bg.width*s,G.bg.height*s); g.globalAlpha=1; return b; }
  /* coloured spotlights on true black */
  ['#17e81e','#ff1a24','#ffd90a','#1289ff','#ff8a0a','#c24bff'].forEach((col,i)=>{
    const x=W*(0.08+i*0.17), beam=g.createLinearGradient(x,0,x,H*.6);
    beam.addColorStop(0,col+'55'); beam.addColorStop(1,'#0000');
    g.fillStyle=beam; g.beginPath(); g.moveTo(x-3,0); g.lineTo(x+3,0); g.lineTo(x+(i<3?80:-30),H*.6); g.lineTo(x+(i<3?30:-80),H*.6); g.fill();
  });
  let seed=7; const rnd=()=>(seed=(seed*16807)%2147483647)/2147483647;
  for (let row=0;row<4;row++){
    g.fillStyle=['#17171c','#101014','#0a0a0d','#050506'][row];
    for (let x=-20;x<W+20;x+=26){
      const y=H*(0.55+row*0.12)+rnd()*22, r=11+rnd()*6+row;
      g.beginPath(); g.arc(x+rnd()*12,y,r,0,7); g.fill(); g.fillRect(x-r,y+r*.6,r*2.4,H);
      if (rnd()<.3){ g.save(); g.translate(x+r,y+r); g.rotate((rnd()-.5)*.8); g.fillRect(-3,-r*3.6,6,r*3.6); g.beginPath(); g.arc(0,-r*3.6,5,0,7); g.fill(); g.restore(); }
    }
  }
  return b;
}
/* z: 0 at the strike line, 1 at the far end */
const scaleAt=z=>1/(1+(V.k||3)*z); /* k: how strongly the neck narrows */
const yAt=z=>V.horizon+(V.hitY-V.horizon)*scaleAt(z);
const xAt=(u,z)=>V.cx+(u*2-1)*V.half*scaleAt(z); /* u 0..1 across the neck */
const laneX=(l,z)=>xAt((l+0.5)/V.n,z);
const noteR=()=>V.half*Math.min(0.22,0.8/V.n);
function quad(u0,u1,z0,z1){
  c.beginPath(); c.moveTo(xAt(u0,z0),yAt(z0)); c.lineTo(xAt(u1,z0),yAt(z0));
  c.lineTo(xAt(u1,z1),yAt(z1)); c.lineTo(xAt(u0,z1),yAt(z1)); c.closePath();
}
function gem(x,y,w,color,star){
  const h=w*0.34;
  c.shadowColor=color; c.shadowBlur=glow('notes',14);
  c.fillStyle=color; c.beginPath(); c.roundRect(x-w/2,y-h/2,w,h,h*.4); c.fill();
  c.shadowBlur=0; c.strokeStyle='#fff'; c.lineWidth=Math.max(1,h*.14);
  c.beginPath(); c.roundRect(x-w*.38,y-h*.28,w*.76,h*.5,h*.22); c.stroke();
  if (star){ c.fillStyle='#fff'; c.font=`${h*1.1}px system-ui`; c.textAlign='center'; c.fillText('★',x,y+h*.38); }
}
/* Clone Hero highway image: drawn in thin slices to get perspective, scrolling with the song */
function drawHighway(img,t,look){
  const tile=look*(img.height/img.width)*0.5; /* seconds covered by one copy */
  const step=3, span=V.hitY-V.horizon;
  for (let y=yAt(1);y<H;y+=step){
    const s=(y+step/2-V.horizon)/span, z=(1/s-1)/(V.k||3), z2=(span/(y+step-V.horizon)-1)/(V.k||3);
    const p=(t+z*look)/tile, frac=p-Math.floor(p), dv=Math.max(0.001,(z-z2)*look/tile);
    const sh=Math.max(1,Math.min(img.height,dv*img.height));
    const sy=Math.min(img.height-sh,(1-frac)*img.height);
    c.drawImage(img,0,sy,img.width,sh,V.cx-V.half*s,y,V.half*2*s,step+0.6);
  }
}
/* round note, same footprint as the target ring */
function disc(x,y,rx,color,star){
  const ry=rx*0.5, oval=(dy,a,b,fill)=>{ c.fillStyle=fill; c.beginPath(); c.ellipse(x,y+dy,a,b,0,0,7); c.fill(); };
  c.shadowColor=color; c.shadowBlur=glow('notes',14); oval(ry*0.22,rx*1.08,ry*1.08,'#e8e8f4'); c.shadowBlur=0; /* rim */
  oval(0,rx*0.95,ry*0.95,color);
  oval(-ry*0.12,rx*0.6,ry*0.6,'#101018');
  oval(-ry*0.3,rx*0.42,ry*0.42,'#fff'); /* raised cap */
  if (star){ c.fillStyle=color; c.font=`${rx*0.8}px system-ui`; c.textAlign='center'; c.fillText('★',x,y+ry*0.25); }
}
/* burst where a note is struck: flash, shockwave ring and sparks */
function drawHits(dt){
  const rx=noteR();
  c.save(); c.globalCompositeOperation='lighter';
  G.fx=G.fx.filter(f=>(f.age+=dt)<0.35);
  for (const f of G.fx){
    const x=laneX(f.lane,0), y=V.hitY, k=f.age/0.35, color=COLORS[f.lane];
    c.globalAlpha=1-k;
    const glow=c.createRadialGradient(x,y,0,x,y,rx*1.7);
    glow.addColorStop(0,'#fff'); glow.addColorStop(0.35,color); glow.addColorStop(1,'#0000');
    c.fillStyle=glow; c.beginPath(); c.ellipse(x,y-rx*0.3,rx*1.7,rx*(1.7-k),0,0,7); c.fill();
    c.strokeStyle=color; c.lineWidth=5*(1-k)+1;
    c.beginPath(); c.ellipse(x,y,rx*(1+k*1.3),rx*(1+k*1.3)*0.45,0,0,7); c.stroke();
    c.fillStyle='#ffe9a0';
    for (const p of f.sparks){
      const px=x+p.vx*rx*k*1.6, py=y-(p.vy*k-2.6*k*k)*rx*1.5;
      c.beginPath(); c.arc(px,py,Math.max(0.5,3.5*(1-k)),0,7); c.fill();
    }
  }
  /* held long notes keep throwing sparks */
  for (const n of G.sustains) for (const l of n.lanes) if (l<5){
    c.globalAlpha=0.9; c.fillStyle=COLORS[l];
    for (let i=0;i<5;i++){ c.beginPath(); c.arc(laneX(l,0)+(Math.random()-.5)*rx*1.6,V.hitY-Math.random()*rx*1.8,1.5+Math.random()*2,0,7); c.fill(); }
  }
  c.restore();
}
/* star power lightning: a big strike on activation, then crackling along the rails */
function bolt(x0,y0,x1,y1,jag,width){
  const pts=[[x0,y0]], n=9, dx=x1-x0, dy=y1-y0, len=Math.hypot(dx,dy)||1;
  for (let i=1;i<n;i++){ const k=i/n, off=(Math.random()-.5)*jag; pts.push([x0+dx*k-dy/len*off, y0+dy*k+dx/len*off]); }
  pts.push([x1,y1]);
  for (const [color,w] of [['#1590ff',width*2.6],['#bff4ff',width]]){
    c.strokeStyle=color; c.lineWidth=w; c.beginPath();
    pts.forEach(([x,y],i)=>i?c.lineTo(x,y):c.moveTo(x,y)); c.stroke();
  }
}
function drawLightning(dt){
  G.zap+=dt;
  const strike=Math.max(0,1-G.zap/0.8); /* 1 at activation, gone after 0.8s */
  c.save(); c.lineCap='round'; c.lineJoin='round'; c.shadowColor='#3df'; c.shadowBlur=16;
  if (strike>0){
    c.globalAlpha=strike*0.3; c.fillStyle='#bff4ff'; c.fillRect(0,0,W,H);
    c.globalAlpha=strike;
    for (const side of [0,1]){
      const top=V.cx+(side?1:-1)*V.half*1.5;
      bolt(top,-10,xAt(side,0),V.hitY,70,3+4*strike);
      bolt(top+(side?60:-60),-10,xAt(side,0.35),yAt(0.35),55,2+2*strike);
    }
  }
  c.globalAlpha=0.85;
  for (const side of [0,1]){
    for (let i=0;i<3;i++){
      const z=i*0.28;
      bolt(xAt(side,z),yAt(z),xAt(side,z+0.28),yAt(z+0.28),20*scaleAt(z),2.2*scaleAt(z)+0.6);
    }
    if (Math.random()<0.12){ const z=Math.random()*0.5, x=xAt(side,z), y=yAt(z); bolt(x,y,x+(side?1:-1)*(30+Math.random()*60),y-20-Math.random()*60,30,1.8); }
  }
  c.restore();
}
function panel(x,y,w,h){ c.fillStyle='#000e'; c.strokeStyle='#5c606a'; c.lineWidth=2; c.beginPath(); c.roundRect(x,y,w,h,10); c.fill(); c.stroke(); }
function text(s,x,y,size,color,align='center'){ c.font=`800 ${size}px "Avenir Next Condensed",Impact,sans-serif`; c.textAlign=align; c.fillStyle=color; c.fillText(s,x,y); }

/* multiplier badge changes colour as it climbs; ten lamps count towards the next one */
const multColor=()=>G.spOn?'#4ff':['#fff','#ffd90a','#17e81e','#c24bff'][Math.min(3,Math.floor(G.streak/10))];
function scorePlate(x,y,w,h){
  panel(x,y,w,h);
  text('SCORE',x+12,y+17,11,'#888c96','left');
  text(Math.round(G.score),x+12,y+41,24,'#fff','left');
  text('★'.repeat(stars())+'☆'.repeat(5-stars()),x+12,y+h-8,16,'#ffd90a','left');
  const r=Math.min(19,w*0.14), mx=x+w-r-9, my=y+h/2, col=multColor();
  c.beginPath(); c.arc(mx,my,r,0,7); c.strokeStyle=col; c.lineWidth=3; c.shadowColor=col; c.shadowBlur=10; c.stroke(); c.shadowBlur=0;
  text(mult()+'x',mx,my+6,18,col);
}
function streakPlate(x,y,w,h){
  panel(x,y,w,h);
  text('NOTE STREAK',x+w/2,y+17,11,'#888c96');
  text(G.streak,x+w/2,y+45,30,'#fff');
  const lit=G.streak>=30?10:G.streak%10, gap=(w-20)/10;
  for (let i=0;i<10;i++){ c.fillStyle=i<lit?multColor():'#26272d'; c.fillRect(x+10+i*gap,y+h-13,gap-2,6); }
}
const HUD_H=72;
function drawTopHud(){
  const y=V.safeTop, w=(W-68)/2; /* pause button sits between the two plates */
  scorePlate(6,y,w,HUD_H); streakPlate(W-6-w,y,w,HUD_H);
}

/* power bar: fixed to the highway's right rail, in the same perspective */
/* fill the current path like the iHero title: white with a blue glow */
function logoGlow(full){
  c.save(); c.shadowColor='#19a8ff'; c.fillStyle='#f4fbff';
  c.shadowBlur=glow('bar',full?28:14); c.fill(); c.shadowBlur=glow('bar',full?14:8); c.fill(); /* twice for a richer halo */
  c.restore();
}
function drawPowerBar(tall){
  if (tall) return drawFlatPowerBar();
  const z0=0.06, z1=padless?0.3:0.38, u0=1.02, u1=1.085, len=z1-z0;
  const full=ready();
  quad(u0,u1,z0,z1); c.fillStyle='#05050fee'; c.fill(); c.strokeStyle='#dde'; c.lineWidth=2; c.stroke();
  if (G.meter>0){ quad(u0+0.01,u1-0.01,z0,z0+len*G.meter); logoGlow(full); }
  for (const q of [0.25,0.5,0.75]){ const z=z0+len*q; c.beginPath(); c.moveTo(xAt(u0,z),yAt(z)); c.lineTo(xAt(u1,z),yAt(z)); c.stroke(); }
  V.bar={x0:xAt(u0,z1),x1:xAt(u1,z0),y0:yAt(z1),y1:yAt(z0)};
  if (!full || !fx.bar) return;
  /* lightning while full: flickering bolts up both sides and sparks jumping off */
  const mid=(u0+u1)/2;
  c.save(); c.lineCap='round'; c.lineJoin='round'; c.shadowColor='#3df'; c.shadowBlur=18;
  quad(u0,u1,z0,z1); c.strokeStyle='#bff4ff'; c.lineWidth=2+Math.random()*2; c.stroke();
  for (const u of [u0,u1]) bolt(xAt(u,z0),yAt(z0),xAt(u,z1),yAt(z1),14,1.4);
  for (let i=0;i<3;i++){
    const z=z0+Math.random()*len, x=xAt(mid,z), y=yAt(z), dx=(Math.random()<.5?-1:1)*(12+Math.random()*18);
    bolt(x,y,x+dx,y+(Math.random()-.5)*30,10,1);
  }
  c.restore();
}

/* layout B: bordered score and streak boxes in the two corners the slanted buttons leave */
function drawCornerHud(){
  const r=$('padB').getBoundingClientRect(), y0=r.top;
  c.fillStyle='#000'; c.fillRect(0,y0,W,r.height); /* hide the neck behind the buttons */
  const pw=Math.min(144,W*0.36);
  streakPlate(8,y0+6,pw,66);
  scorePlate(W-pw-8,r.bottom-76,pw,66);
}

const BAR_H=18;
/* portrait: fills left to right across the screen, under the highway */
function drawFlatPowerBar(){
  /* with buttons: edge to edge, flush on top of them. Controller mode: a rounded bar at the bottom of the screen */
  const x=padless?8:0, y=V.barY, w=W-x*2, h=BAR_H, r=padless?9:0, full=ready();
  c.beginPath(); c.rect(x,y,w,h); if (r){ c.beginPath(); c.roundRect(x,y,w,h,r); } c.fillStyle='#05050f'; c.fill();
  if (G.meter>0){ c.beginPath(); c.roundRect(x,y,Math.max(r?h:0,w*G.meter),h,r); logoGlow(full); }
  c.beginPath();
  if (r) c.roundRect(x,y,w,h,r); else { c.moveTo(0,y); c.lineTo(W,y); c.moveTo(0,y+h-1); c.lineTo(W,y+h-1); }
  c.strokeStyle='#dde'; c.lineWidth=2; c.stroke();
  for (const q of [0.25,0.5,0.75]){ c.beginPath(); c.moveTo(x+w*q,y); c.lineTo(x+w*q,y+h); c.stroke(); }
  V.bar={x0:x,x1:x+w,y0:y,y1:padless?H:y+h-12}; /* short reach downwards so thumbs on the buttons don't set it off */
  if (!full || !fx.bar) return;
  c.save(); c.lineCap='round'; c.lineJoin='round'; c.shadowColor='#3df'; c.shadowBlur=18;
  for (const yy of [y,y+h]) bolt(x,yy,x+w,yy,12,1.4);
  for (let i=0;i<5;i++){
    const bx=x+Math.random()*w, up=Math.random()<.5;
    bolt(bx,up?y:y+h,bx+(Math.random()-.5)*30,up?y-8-Math.random()*12:y+h+4+Math.random()*6,8,1);
  }
  c.restore();
}

let frames=0, counted=0;
function countFrame(ts){
  frames++;
  if (ts-counted<500) return;
  if (ts-counted<1000) $('fps').textContent=Math.round(frames*1000/(ts-counted))+' fps';
  frames=0; counted=ts;
}
function frame(ts){
  if (!G||G.paused) return;
  const dt=Math.min(0.05,(ts-last)/1000||0.016); last=ts;
  countFrame(ts);
  const t=now(), look=1.6/speed*(V.stretch||1), active=LAYOUT[diff].length;
  slideRepeats(t);
  for (let i=G.head;i<G.notes.length;i++){
    const n=G.notes[i];
    if (n.t>t-WINDOW) break;
    if (!n.state){ n.state=2; breakStreak(); if(n.sp>=0) G.phrases[n.sp]=-1; }
  }
  while (G.head<G.notes.length && G.notes[G.head].t<t-WINDOW) G.head++;
  G.sustains=G.sustains.filter(n=>{
    const holding=n.lanes[0]===7?G.held.some(Boolean):n.lanes.every(l=>G.held[l]>0);
    if (!holding||t>=n.end){ n.end=0; return false; }
    G.score+=25*n.lanes.length*mult()*dt*2; n.lanes.forEach(l=>{if(l<5)G.flash[l]=1});
    return true;
  });
  if (G.spOn){ G.meter-=dt/16; if(G.meter<=0){G.meter=0;G.spOn=false;} }

  syncVideo(t);
  c.clearRect(0,0,W,H); c.drawImage(backdrop,0,0,W,H);
  if (G.highway) drawHighway(G.highway,t,look);
  else { /* black fretboard */
    const wood=c.createLinearGradient(V.cx-V.half,0,V.cx+V.half,0);
    for (let i=0;i<=8;i++) wood.addColorStop(i/8,i%2?'#101014':'#060608');
    quad(0,1,-0.2,1); c.fillStyle=wood; c.fill();
  }
  for (let l=active;l<V.n;l++){ quad(l/V.n,(l+1)/V.n,-0.2,1); c.fillStyle='#0006'; c.fill(); }
  c.strokeStyle='#667'; c.lineWidth=1;
  const fret=0.25;
  for (let ft=Math.ceil((t-0.3)/fret)*fret; ft<t+look; ft+=fret){
    const z=(ft-t)/look; c.beginPath(); c.moveTo(xAt(0,z),yAt(z)); c.lineTo(xAt(1,z),yAt(z)); c.stroke();
  }
  for (let i=0;i<=V.n;i++){
    const edge=i===0||i===V.n;
    c.strokeStyle=edge?(G.spOn?'#5cf':'#dde'):'#889'; c.lineWidth=edge?5:1.5;
    c.beginPath(); c.moveTo(xAt(i/V.n,-0.2),yAt(-0.2)); c.lineTo(xAt(i/V.n,1),yAt(1)); c.stroke();
  }
  /* strike line targets */
  for (let l=0;l<V.n;l++){
    const x=laneX(l,0), rx=noteR(), on=l<active;
    G.flash[l]=Math.max(0,G.flash[l]-dt*5);
    c.globalAlpha=on?1:0.3;
    if (G.flash[l]>0 && fx.flame){
      const f=c.createLinearGradient(x,V.hitY-rx*2.2,x,V.hitY);
      f.addColorStop(0,'#0000'); f.addColorStop(1,COLORS[l]);
      c.fillStyle=f; c.beginPath(); c.moveTo(x-rx,V.hitY); c.quadraticCurveTo(x,V.hitY-rx*4*G.flash[l],x+rx,V.hitY); c.fill();
    }
    c.strokeStyle=COLORS[l]; c.lineWidth=6; c.shadowColor=COLORS[l]; c.shadowBlur=on?glow('ring',12):0;
    c.beginPath(); c.ellipse(x,V.hitY,rx,rx*0.42,0,0,7); c.stroke();
    if (G.held[l]){ c.fillStyle=COLORS[l]; c.fill(); }
    c.shadowBlur=0; c.globalAlpha=1;
  }
  /* sustain tails, then gems far-to-near */
  const vis=G.sustains.slice();
  for (let i=Math.max(0,G.head-8);i<G.notes.length&&G.notes[i].t<t+look;i++) vis.push(G.notes[i]);
  for (const n of vis){
    if (!n.end||n.state===2) continue;
    const z0=Math.max(0,(n.t-t)/look), z1=Math.min(1,(n.end-t)/look);
    if (z1<=z0) continue;
    for (const l of n.lanes){
      if (l===7){ quad(0.05/V.n,(active-0.05)/V.n,z0,z1); c.fillStyle='#b64cff55'; }
      else { quad((l+0.4)/V.n,(l+0.6)/V.n,z0,z1); c.fillStyle=COLORS[l]+'cc'; }
      c.fill();
    }
  }
  for (let i=vis.length-1;i>=0;i--){
    const n=vis[i];
    if (n.state===1) continue;
    const z=(n.t-t)/look; if(z<-0.12||z>1) continue;
    const s=scaleAt(z), y=yAt(z), star=n.sp>=0&&G.phrases[n.sp]>0;
    for (const l of n.lanes){
      if (l===7){ const a=xAt(0,z), b=xAt(active/V.n,z); gem((a+b)/2,y,(b-a)*.96,'#b64cff',false); }
      else disc(laneX(l,z),y,noteR()*s,G.spOn?'#4ff':COLORS[l],star);
    }
  }
  if (fx.burst) drawHits(dt); else G.fx=[];
  if (G.spOn && fx.storm) drawLightning(dt);
  /* HUD */
  const tall=layout==='portrait';
  if (slanted()) drawCornerHud();
  else if (tall) drawTopHud();
  else if (padless){
    const pw=Math.min(180,V.cx-V.half*0.45-V.left-10), y=H*0.24;
    scorePlate(V.left,y,pw,66); streakPlate(V.right-pw,y,pw,66);
  }
  else {
    const pw=Math.max(120,Math.min(210,(V.cx-V.half*0.5)-V.left-10));
    scorePlate(V.left+6,8,pw,66); streakPlate(V.right-pw-6,8,pw,66);
  }
  drawPowerBar(tall);
  if (t<0) text(G.song.name,V.cx,(V.top+V.hitY)/2,22,'#fff');

  if (t>G.length+0.3 || (G.head>=G.notes.length && !G.sustains.length && t>G.notes.at(-1).t+3 && t>G.length-1)) return finish();
  requestAnimationFrame(frame);
}

/* ---------- power bar setting ---------- */
let liveBar=store.get('liveBar','0')==='1';
function renderLive(){ const b=$('liveBar'); b.textContent=liveBar?'Actively fill: On':'Actively fill: Off'; b.className=liveBar?'sel':''; }
$('liveBar').onclick=()=>{liveBar=!liveBar;store.set('liveBar',liveBar?'1':'0');renderLive()};

/* ---------- find songs (data in setlists.js) ---------- */
let findGame=null;
const el=(tag,text,cls)=>{const e=document.createElement(tag); if(text) e.textContent=text; if(cls) e.className=cls; return e;};
const enchor=(t,a)=>'https://www.enchor.us/?name='+encodeURIComponent(t)+'&artist='+encodeURIComponent(a);
/* ----- full lists, loaded from Wikipedia and saved on the phone ----- */
function parseSongs(html){
  const doc=new DOMParser().parseFromString(html,'text/html');
  doc.querySelectorAll('sup,style,.sortkey,[style*="display:none"],[style*="display: none"]').forEach(e=>e.remove());
  const main=[], dlc=[]; let h2='', h3='';
  const clean=s=>s.replace(/\[[^\]]*\]/g,'').replace(/["“”]/g,'').replace(/[†‡*^|]/g,'').replace(/\s+/g,' ').trim();
  for (const node of doc.querySelectorAll('h2,h3,table.wikitable')){
    if (node.tagName==='H2'){ h2=node.textContent; h3=''; continue; }
    if (node.tagName==='H3'){ h3=node.textContent; continue; }
    const grid=[];
    [...node.rows].forEach((tr,y)=>{
      grid[y]||=[]; let x=0;
      for (const cell of tr.cells){
        while (grid[y][x]!==undefined) x++;
        for (let r=0;r<cell.rowSpan;r++) for (let k=0;k<cell.colSpan;k++) (grid[y+r]||=[])[x+k]=clean(cell.textContent);
        x+=cell.colSpan;
      }
    });
    let s=-1,a=-1,start=0;
    for (let y=0;y<Math.min(3,grid.length)&&s<0;y++){
      const i=grid[y].findIndex(v=>/^(song|title|track)/i.test(v||'')), j=grid[y].findIndex(v=>/artist/i.test(v||''));
      if (i>=0&&j>=0){ s=i; a=j; start=y+1; }
    }
    if (s<0) continue;
    const to=/download|dlc|track pack/i.test(h2+' '+h3)?dlc:main;
    for (const row of grid.slice(start)) if (row[s]&&row[a]&&!/^(song|title)/i.test(row[s])) to.push(row[s]+'|'+row[a]);
  }
  return {main,dlc};
}
async function wikiPage(title){
  const r=await fetch('https://en.wikipedia.org/w/api.php?action=parse&prop=text&format=json&formatversion=2&redirects=1&origin=*&page='+encodeURIComponent(title));
  if (!r.ok) throw new Error('offline');
  const j=await r.json();
  return j.parse?parseSongs(j.parse.text):{main:[],dlc:[]};
}
const RB_LAST={'Rock Band':2010,'Rock Band 2':2010,'Rock Band 3':2015,'Rock Band 4':2024};
const WIKI={'Guitar Hero III':'Guitar Hero III: Legends of Rock','Guitar Hero: World Tour':'Guitar Hero World Tour'};
async function fullList(game){
  const uniq=l=>[...new Set(l)].join('\n');
  const base=await wikiPage('List of songs in '+(WIKI[game.name]||game.name));
  const last=RB_LAST[game.name];
  if (last) for (let y=2007;y<=last;y++){
    const p=await wikiPage(y+' in downloadable songs for the Rock Band series');
    base.dlc.push(...p.main,...p.dlc);
  }
  return {main:uniq(base.main),dlc:uniq(base.dlc)};
}
function renderFind(){
  const body=$('findBody'); body.textContent='';
  if (!findGame){
    for (const s of SETLISTS){
      const d=el('details'); d.append(el('summary',s.series));
      for (const g of s.games){ const b=el('button',g.name+(g.noDlc?'':' + DLC')); b.onclick=()=>{findGame=g;renderFind()}; d.append(b); }
      body.append(d);
    }
    return;
  }
  const search=el('input'); search.type='search'; search.placeholder='Filter '+findGame.name;
  const out=el('div'), note=el('div','','hint');
  const game=findGame, key='wiki_'+game.name;
  let full=null; try{ full=JSON.parse(store.get(key,'')); }catch{}
  const draw=()=>{
    out.textContent=''; const q=search.value.trim().toLowerCase();
    for (const [key,title] of [['main','Main Setlist'],['dlc','DLC Songs']]){
      out.append(el('h2',title,'group'));
      const rows=(full?.[key]||game[key]||'').split('\n').filter(Boolean).map(l=>l.split('|')).sort((a,b)=>a[0].localeCompare(b[0]));
      if (!rows.length) out.append(el('div',key==='dlc'&&findGame.noDlc?'This game had no DLC.':'None loaded.','empty'));
      for (const [t,a] of rows.filter(r=>r.join(' ').toLowerCase().includes(q))){
        const row=el('div','','song'), info=el('div','','info'), get=el('a','Get','btn');
        info.append(el('div',t),el('small',a));
        get.href=enchor(t,a); get.target='_blank'; get.rel='noopener';
        get.onclick=()=>{ navigator.clipboard?.writeText(t+' '+a).catch(()=>{}); };
        row.append(info,get); out.append(row);
      }
    }
  };
  search.oninput=draw; body.append(search,note,out); draw();
  if (full) return;
  note.textContent='Loading the full list from Wikipedia…';
  fullList(game).then(f=>{
    if (!f.main&&!f.dlc) throw new Error('empty');
    full=f; store.set(key,JSON.stringify(f));
    note.textContent=(f.main?f.main.split('\n').length:0)+' disc songs, '+(f.dlc?f.dlc.split('\n').length:0)+' DLC songs'; draw();
  }).catch(()=>{ note.textContent='Could not load the full list. Check your internet, then open this game again.'; });
}
$('openFind').onclick=()=>{findGame=null;renderFind();show('find')};
$('closeFind').onclick=()=>{ if(findGame){findGame=null;renderFind()} else show('settings'); };

renderLive(); renderLayout(); renderStyle(); renderModes(); renderDiffs(); renderControls(); renderPerf(); renderSort(); renderList();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js',{updateViaCache:'none'}).catch(()=>{});
