import fs from 'fs';
const code=fs.readFileSync(new URL('./panel.js', import.meta.url),'utf8'), BASE='http://192.168.50.51:9998';
const log=m=>console.log(new Date().toLocaleTimeString('he-IL',{hour12:false}),m);
const attached=new Set(); const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function attach(pg){ attached.add(pg.id);
  const ws=new WebSocket(pg.webSocketDebuggerUrl); let id=0; const pend={};
  const send=(method,params={})=>new Promise(r=>{const i=++id;pend[i]=r;ws.send(JSON.stringify({id:i,method,params}))});
  ws.onmessage=e=>{const m=JSON.parse(e.data); if(m.id&&pend[m.id]){pend[m.id](m);delete pend[m.id]}};
  ws.onopen=async()=>{ await send('Page.enable');
    const r=await send('Page.addScriptToEvaluateOnNewDocument',{source:code});
    const e=await send('Runtime.evaluate',{expression:code});
    log('attached '+pg.id.slice(0,6)+' script id '+(r.result&&r.result.identifier)+(e.result&&e.result.exceptionDetails?' EXC':'')); };
  ws.onclose=()=>{ attached.delete(pg.id); log('detached '+pg.id.slice(0,6)); };
  ws.onerror=()=>{ try{ws.close()}catch(e){} };
}
log('watcher started');
// The TV's address changes when it moves between cable and Wi-Fi: when BASE stops answering,
// look for the Inspector (port 9998) on the rest of the same /24 and follow it.
const PREFIX=BASE.replace(/^http:\/\//,'').replace(/\.\d+:\d+$/,'.');
let base=BASE, lastScan=0;
async function probe(b){ try{ return await (await fetch(b+'/json',{signal:AbortSignal.timeout(700)})).json(); }catch(e){ return null; } }
async function scan(){ const hits=await Promise.all(Array.from({length:254},async(_,i)=>{ const b='http://'+PREFIX+(i+1)+':9998'; const j=await probe(b); return j&&j.some(p=>/freetv\.tv/.test(p.url))?b:null; })); return hits.find(Boolean)||null; }
for(;;){ let pages=await probe(base);
  if(!pages&&Date.now()-lastScan>10000){ lastScan=Date.now(); const f=await scan(); if(f){ if(f!==base) log('TV found at '+f); base=f; pages=await probe(base); } }
  if(pages) for(const p of pages) if(/uat-web\.freetv\.tv/.test(p.url)&&!attached.has(p.id)) attach(p);
  await sleep(2000); }
