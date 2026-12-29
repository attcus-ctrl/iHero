/* Clone Hero format readers: song.ini, notes.chart, notes.mid, .sng, .zip */
'use strict';
const DIFFS = ['easy','medium','hard','expert'];

function decodeText(buf){
  const u = new Uint8Array(buf);
  if (u[0]===0xFF && u[1]===0xFE) return new TextDecoder('utf-16le').decode(u);
  if (u[0]===0xFE && u[1]===0xFF) return new TextDecoder('utf-16be').decode(u);
  try { return new TextDecoder('utf-8',{fatal:true}).decode(u); }
  catch { return new TextDecoder('windows-1252').decode(u); }
}
function parseIni(text){
  const o = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([^=;\[]+?)\s*=\s*(.*?)\s*$/);
    if (m) o[m[1].toLowerCase()] = m[2].replace(/<[^>]*>/g,'');
  }
  return o;
}
/* tempos: [{tick,bpm}] -> function tick => seconds */
function tempoMap(tempos, res){
  tempos.sort((a,b)=>a.tick-b.tick);
  if (!tempos.length || tempos[0].tick>0) tempos.unshift({tick:0,bpm:120});
  let t = 0;
  for (let i=0;i<tempos.length;i++){
    if (i) t += (tempos[i].tick-tempos[i-1].tick)/res*60/tempos[i-1].bpm;
    tempos[i].time = t;
  }
  return tick => {
    let lo=0, hi=tempos.length-1;
    while(lo<hi){ const m=(lo+hi+1)>>1; if(tempos[m].tick<=tick) lo=m; else hi=m-1; }
    const s=tempos[lo]; return s.time+(tick-s.tick)/res*60/s.bpm;
  };
}
/* raw: [{tick,len,lane}] lane 0-4, 7=open. Returns chords in seconds. */
function group(raw, sp, toSec, shift){
  raw.sort((a,b)=>a.tick-b.tick);
  const out=[]; let last=null;
  for (const n of raw){
    if (!last || n.tick!==last.tick){ last={tick:n.tick,t:toSec(n.tick)+shift,lanes:[],end:0,sp:-1}; out.push(last); }
    if (!last.lanes.includes(n.lane)) last.lanes.push(n.lane);
    if (n.len>0) last.end=Math.max(last.end,toSec(n.tick+n.len)+shift);
  }
  sp.sort((a,b)=>a.tick-b.tick);
  sp.forEach((p,i)=>{ for(const c of out) if(c.tick>=p.tick && c.tick<p.tick+Math.max(p.len,1)) c.sp=i; });
  return out.map(c=>({t:c.t,lanes:c.lanes.sort(),end:c.end,sp:c.sp}));
}

function parseChart(text, delaySec=0){
  const sections={}; let cur=null;
  for (const line of text.replace(/^\uFEFF/,'').split(/\r?\n/)){
    const s=line.trim(); const h=s.match(/^\[(.+)\]$/);
    if (h){ cur=sections[h[1]]=[]; continue; }
    if (!cur || s==='{' || s==='}' || !s) continue;
    const eq=s.indexOf('='); if(eq>0) cur.push([s.slice(0,eq).trim(), s.slice(eq+1).trim()]);
  }
  const song=Object.fromEntries(sections.Song||[]);
  const res=Number(song.Resolution)||192;
  const tempos=(sections.SyncTrack||[]).filter(([,v])=>v.startsWith('B '))
    .map(([k,v])=>({tick:+k,bpm:+v.split(/\s+/)[1]/1000}));
  const toSec=tempoMap(tempos,res);
  const shift=delaySec+(Number(song.Offset)||0);
  for (const inst of ['Single','DoubleBass','DoubleRhythm','DoubleGuitar']){
    const out={};
    for (const d of DIFFS){
      const sec=sections[d[0].toUpperCase()+d.slice(1)+inst]; if(!sec) continue;
      const raw=[], sp=[];
      for (const [k,v] of sec){
        const p=v.split(/\s+/);
        if (p[0]==='N'){ const n=+p[1]; if(n<=4||n===7) raw.push({tick:+k,len:+p[2],lane:n}); }
        else if (p[0]==='S' && p[1]==='2') sp.push({tick:+k,len:+p[2]});
      }
      if (raw.length) out[d]=group(raw,sp,toSec,shift);
    }
    if (Object.keys(out).length) return out;
  }
  return {};
}

function parseMidi(buf, delaySec=0){
  const u=new Uint8Array(buf), dv=new DataView(buf);
  const str=(a,n)=>String.fromCharCode(...u.subarray(a,a+n));
  if (str(0,4)!=='MThd') throw new Error('Not a MIDI file');
  const res=dv.getUint16(12);
  let pos=8+dv.getUint32(4);
  const tracks=[], tempos=[];
  while (pos+8<=u.length){
    const id=str(pos,4), len=dv.getUint32(pos+4); let p=pos+8; const end=Math.min(p+len,u.length); pos+=8+len;
    if (id!=='MTrk') continue;
    const tr={name:'',notes:[],sysex:[],enhanced:false}; const open=new Map();
    let tick=0, status=0;
    const vlq=()=>{let v=0,b; do{b=u[p++]; v=(v<<7)|(b&0x7f);}while(b&0x80 && p<end); return v;};
    while (p<end){
      tick+=vlq();
      let b=u[p];
      if (b&0x80){ p++; } else b=status;
      if (b===0xFF){
        const type=u[p++], n=vlq();
        if (type===0x51) tempos.push({tick,bpm:60000000/((u[p]<<16)|(u[p+1]<<8)|u[p+2])});
        else if (type>=1 && type<=7){
          const s=str(p,n);
          if (type===3) tr.name=s.trim();
          if (s.includes('ENHANCED_OPENS')) tr.enhanced=true;
        }
        p+=n;
      } else if (b===0xF0||b===0xF7){
        const n=vlq(); const d=u.subarray(p,p+n); p+=n;
        /* Phase Shift open-note marker: PS 00 00 diff 01 on/off */
        if (d[0]===0x50&&d[1]===0x53&&d[2]===0&&d[3]===0&&d[5]===1) tr.sysex.push({tick,diff:d[4],on:d[6]===1});
      } else {
        status=b; const hi=b&0xF0;
        const d1=u[p++]; const d2=(hi===0xC0||hi===0xD0)?0:u[p++];
        if (hi===0x90&&d2>0) open.set(d1,tick);
        else if ((hi===0x80||(hi===0x90&&d2===0)) && open.has(d1)){
          tr.notes.push({note:d1,tick:open.get(d1),len:tick-open.get(d1)}); open.delete(d1);
        }
      }
    }
    tracks.push(tr);
  }
  const toSec=tempoMap(tempos,res);
  const tr=['PART GUITAR','T1 GEMS','PART BASS','PART RHYTHM','PART GUITAR COOP']
    .map(n=>tracks.find(t=>t.name===n)).find(Boolean);
  if (!tr) return {};
  const cutoff=Math.floor(res/3)+1;
  let sp=tr.notes.filter(n=>n.note===116);
  if (!sp.length) sp=tr.notes.filter(n=>n.note===103);
  const out={};
  DIFFS.forEach((d,i)=>{
    const base=60+12*i, raw=[];
    const ranges=[]; let start=null;
    for (const s of tr.sysex) if (s.diff===i||s.diff===255){
      if (s.on) start=s.tick; else if (start!==null){ ranges.push([start,s.tick]); start=null; }
    }
    for (const n of tr.notes){
      let lane=n.note-base;
      if (lane===-1 && tr.enhanced) lane=7;
      else if (lane<0||lane>4) continue;
      else if (lane===0 && ranges.some(([a,b])=>n.tick>=a&&n.tick<b)) lane=7;
      raw.push({tick:n.tick,len:n.len<=cutoff?0:n.len,lane});
    }
    if (raw.length) out[d]=group(raw,sp.map(x=>({tick:x.tick,len:x.len})),toSec,delaySec);
  });
  return out;
}

/* Fit a chart to the chosen difficulty: Easy=G R Y, Medium=+B, Hard/Expert=+O */
function fitChart(charts, diff){
  const i=DIFFS.indexOf(diff);
  let src=diff, auto=false;
  if (!charts[diff]){
    auto=true;
    src=DIFFS.slice(i+1).find(d=>charts[d]) || DIFFS.slice(0,i).reverse().find(d=>charts[d]);
  }
  if (!src) return {notes:[],auto};
  const max=[3,4,5,5][i];
  const gap=auto?[0.45,0.28,0.14,0][i]:0;
  const notes=[]; let prev=-1e9;
  for (const c of charts[src]){
    if (c.t-prev<gap) continue;
    prev=c.t;
    let lanes=c.lanes.includes(7)?[7]:[...new Set(c.lanes.map(l=>Math.min(l,max-1)))];
    if (auto && i===0) lanes=lanes.slice(0,1);
    notes.push({t:c.t,lanes,end:c.end-c.t>0.12?c.end:0,sp:c.sp});
  }
  return {notes,auto};
}

/* ---------- containers ---------- */
const slice=async(blob,a,n)=>new Uint8Array(await blob.slice(a,a+n).arrayBuffer());

/* returns [{path, data:()=>Promise<ArrayBuffer>}] */
async function readZip(file){
  const tail=await slice(file,Math.max(0,file.size-66000),66000);
  const tv=new DataView(tail.buffer);
  let e=tail.length-22; while(e>=0 && tv.getUint32(e,true)!==0x06054b50) e--;
  if (e<0) throw new Error('Not a readable zip');
  const count=tv.getUint16(e+10,true), size=tv.getUint32(e+12,true), off=tv.getUint32(e+16,true);
  if (off===0xFFFFFFFF||count===0xFFFF) throw new Error('Zip64 not supported: use smaller zips');
  const cd=await slice(file,off,size), v=new DataView(cd.buffer), out=[];
  for (let i=0,p=0;i<count;i++){
    const method=v.getUint16(p+10,true), csize=v.getUint32(p+20,true),
      nl=v.getUint16(p+28,true), xl=v.getUint16(p+30,true), cl=v.getUint16(p+32,true), lo=v.getUint32(p+42,true);
    const path=decodeText(cd.slice(p+46,p+46+nl).buffer);
    p+=46+nl+xl+cl;
    if (path.endsWith('/')||path.startsWith('__MACOSX')) continue;
    out.push({path, data:async()=>{
      const h=await slice(file,lo,30), hv=new DataView(h.buffer);
      const start=lo+30+hv.getUint16(26,true)+hv.getUint16(28,true);
      const part=file.slice(start,start+csize);
      if (method===0) return part.arrayBuffer();
      if (method===8) return new Response(part.stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer();
      throw new Error('Unsupported zip compression');
    }});
  }
  return out;
}

async function readSng(file){
  const head=await slice(file,0,26);
  if (String.fromCharCode(...head.subarray(0,6))!=='SNGPKG') throw new Error('Not a .sng file');
  const mask=head.slice(10,26);
  let pos=26;
  const u64=async()=>{const v=new DataView((await slice(file,pos,8)).buffer); pos+=8; return Number(v.getBigUint64(0,true));};
  const metaLen=await u64();
  const m=await slice(file,pos,metaLen), mv=new DataView(m.buffer); pos+=metaLen;
  const td=new TextDecoder(), meta={};
  let p=8;
  for (let i=0,n=Number(mv.getBigUint64(0,true));i<n;i++){
    const str=()=>{const l=mv.getInt32(p,true); p+=4; const s=td.decode(m.subarray(p,p+l)); p+=l; return s;};
    const k=str(); meta[k.toLowerCase()]=str().replace(/<[^>]*>/g,'');
  }
  const idxLen=await u64();
  const x=await slice(file,pos,idxLen), xv=new DataView(x.buffer); pos+=idxLen;
  const files=[]; p=8;
  for (let i=0,n=Number(xv.getBigUint64(0,true));i<n;i++){
    const l=x[p++]; const path=td.decode(x.subarray(p,p+l)); p+=l;
    const len=Number(xv.getBigUint64(p,true)); p+=8;
    const at=Number(xv.getBigUint64(p,true)); p+=8;
    files.push({path, data:async()=>{
      const d=await slice(file,at,len);
      for (let j=0;j<d.length;j++) d[j]^=mask[j%16]^(j&0xFF);
      return d.buffer;
    }});
  }
  return {meta,files};
}
if (typeof module!=='undefined') module.exports={parseIni,parseChart,parseMidi,fitChart,readZip,readSng,decodeText};
