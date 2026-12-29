import { jsPDF } from 'jspdf';
import fontUrl from './Gujarati.ttf';
import licenseUrl from './Gujarati-OFL.txt';
import { drawGraph } from './diagram';
import { getStrokeBounds } from '../utils/canvasHitTest';

export const reference=/^\[\[figure:([A-Z0-9_-]{6}):([a-f0-9-]{36})\]\]$/;
const family='StudyGujarati, Arial, sans-serif';
export async function loadFont() {
  const fonts=await document.fonts.load('20px StudyGujarati','ગુજરાતી');
  if (!fonts.length) throw Error('Gujarati font unavailable. Reload before exporting.');
}
export function sections(content,roomId,figures) {
  const result=[];
  let count=0;
  let code=false;
  for (let line of content.split(/\r?\n/)) {
    if (line.trim().startsWith('```')) {code=!code;continue;}
    const ref=!code && reference.exec(line.trim());
    if (ref) {
      const figure=++count<=32 && ref[1]===roomId.toUpperCase() && figures.find(f=>f.id===ref[2]);
      result.push(figure ? {kind:'figure',figure,text:figure.title.replaceAll(roomId.toUpperCase(),'[room]')} : {kind:'missing',text:'Figure unavailable'});
      continue;
    }
    // Strip non-active references too, including quoted or fenced examples.
    line=line.replace(/\[\[figure:[^\]\n]*\]\]/gi,'[figure]').replaceAll(roomId.toUpperCase(),'[room]');
    if (!line.trim()) continue;
    if (code) {result.push({kind:'code',text:line});continue;}
    if (line.trim()==='---') {result.push({kind:'break',text:''});continue;}
    const prefix=/^(#{1,3}|>|[-*•])\s+/.exec(line);
    const kind=prefix ? ({'#':'h1','##':'h2','###':'h3','>':'quote'}[prefix[1]]||'bullet'):'body';
    const text=line.slice(prefix?.[0].length||0).replace(/\*\*([^*]+)\*\*|`([^`]+)`/g,'$1$2');
    result.push({kind,text:(kind==='bullet'?'•  ':'')+text});
  }
  return result;
}

function printInk(color) {
  if (!color?.startsWith('#')) return color;
  const hex=color.length===4 ? color.slice(1).split('').map(c=>c+c).join('') : color.slice(1,7);
  if (!/^[a-f\d]{6}$/i.test(hex)) return '#19322e';
  let rgb=[0,2,4].map(i=>parseInt(hex.slice(i,i+2),16));
  while (rgb.reduce((v,c,i)=>v+[.2126,.7152,.0722][i]*Math.pow(c/255,2.2),0)>.17)
    rgb=rgb.map(c=>Math.floor(c*.88));
  return '#'+rgb.map(c=>c.toString(16).padStart(2,'0')).join('');
}

// Independent world-space render. Never resize or pan the shared canvas.
export function picture(data,scope,hidden=false,limit=4096) {
  const {strokes,figures,selected,draw,roomId}=data;
  const group=typeof scope==='object'?scope:null;
  const ids=new Set(group?.members || [selected]);
  const marks=scope==='all'?strokes:strokes.filter(s=>ids.has(s.strokeId));
  const graphs=group?[group]:scope==='all'?figures:[];
  if (marks.length>50000) throw Error('Over 50,000 segments. Choose a smaller figure or selection.');
  const canvas=document.createElement('canvas');
  const ctx=canvas.getContext('2d');
  let l=Infinity,t=Infinity,r=-Infinity,b=-Infinity;
  const clean=s=>hidden?'?':String(s||'').replaceAll(roomId.toUpperCase(),'[room]');
  for (const item of [...marks,...graphs.flatMap(f=>f.nodes)]) {
    const box=getStrokeBounds(item);
    const pad=Math.max(18,item.size||0);
    l=Math.min(l,box.minX-pad);r=Math.max(r,box.maxX+pad);
    t=Math.min(t,box.minY-pad);b=Math.max(b,box.maxY+pad);
    if (item.type==='text') {
      const size=item.size>=10?item.size:18;
      ctx.font='700 '+size+'px '+family;
      const lines=String(item.text||'').split('\n');
      const w=Math.max(...lines.map(line=>ctx.measureText(line).width));
      const left=item.align==='right'?box.maxX-w:item.align==='center'?(box.maxX+box.minX-w)/2:box.minX;
      l=Math.min(l,left-pad);r=Math.max(r,left+w+pad);
      b=Math.max(b,box.minY+lines.length*size*1.32+pad);
    }
  }
  if (!Number.isFinite(l+t+r+b)) return null;
  const z=Math.min(3,limit/(r-l),limit/(b-t),Math.sqrt(7990000/((r-l)*(b-t))));
  canvas.width=Math.max(1,Math.ceil((r-l)*z));
  canvas.height=Math.max(1,Math.ceil((b-t)*z));
  ctx.scale(z,z);ctx.translate(-l,-t);
  for (const s of marks) draw(ctx,{...s,color:printInk(s.color),text:clean(s.text)},false);
  for (const f of graphs) drawGraph(ctx,{...f,nodes:f.nodes.map(n=>({...n,label:clean(n.label)}))},false);
  ctx.resetTransform();ctx.globalCompositeOperation='destination-over';
  ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);
  return canvas;
}

export function download(blob,name) {
  if (!blob) throw Error('Could not encode file.');
  const a=document.createElement('a');
  a.download='StudySync-'+name;
  a.href=URL.createObjectURL(blob);
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),30000);
}
export async function pdf(data) {
  await loadFont();
  const doc=new jsPDF({unit:'mm',format:'a4',compress:true});
  const sheet=document.createElement('canvas');
  sheet.width=1260;sheet.height=1782;
  const c=sheet.getContext('2d');
  const ink='#172e2b',teal='#086358';
  let page=0,y;
  function start() {
    if (++page>80) throw Error('Over 80 pages. Shorten the material before exporting.');
    if (page>1) doc.addPage();
    c.fillStyle='#fff';c.fillRect(0,0,1260,1782);
    c.fillStyle=teal;c.font='700 23px '+family;
    c.fillText('StudySync    /    REVISION NOTES',90,86);
    c.fillRect(90,110,1080,3);
    c.fillText(String(page).padStart(2,'0'),1120,1706);
    c.fillStyle=ink;c.font='22px '+family;
    c.fillText('Recall the idea. Check the diagram. Try again.',90,1706);
    y=160;
  }
  function save() {
    doc.addImage(sheet.toDataURL('image/jpeg',.95),'JPEG',0,0,210,297);
  }
  function fit(h) {
    if (y+h>1630 && y>160) {save();start();}
  }
  start();
  const segmenter=new Intl.Segmenter('gu',{granularity:'grapheme'});
  function block({kind,text,figure}) {
    if (kind==='break') {if (y>160) {save();start();}return;}
    const size=({h1:54,h2:42,h3:35,figure:32,code:26})[kind]||30;
    const title=kind.startsWith('h') || kind==='figure';
    const height=Math.ceil(size*1.6);
    const font=(title?'700 ':'400 ')+size+'px '+family;
    const image=figure && picture(data,figure,false,1500);
    const ratio=image?Math.min(1040/image.width,520/image.height):0;
    const imageH=image?image.height*ratio:0;
    fit(height+(title?90:0)+imageH);
    c.font=font;
    let row='';
    function write() {
      fit(height);c.font=font;
      if (kind==='quote'||kind==='code') {
        c.fillStyle='#edf6f3';c.fillRect(90,y,1080,height);
        c.fillStyle=teal;c.fillRect(90,y,6,height);
      }
      c.fillStyle=title && kind!=='h1'?teal:ink;
      c.fillText(row.trimEnd(),kind==='quote'||kind==='code'?112:90,y+size*1.14);
      y+=height;row='';
    }
    for (const part of text.split(/(\s+)/)) {
      if (row && c.measureText(row+part).width>1028) write();
      if (c.measureText(part).width>1028) {
        for (const {segment} of segmenter.segment(part)) {
          if (c.measureText(row+segment).width>1028) write();
          row+=segment;
        }
      } else if (row||part.trim()) row+=part;
    }
    if (row) write();
    if (image) {
      fit(imageH+12);
      c.drawImage(image,(1260-image.width*ratio)/2,y,image.width*ratio,imageH);
      y+=imageH+12;
    } else if (figure) {row='Figure unavailable';write();}
    y+=14;
  }
  data.blocks.forEach(block);
  save();
  download(doc.output('blob'),'notes.pdf');
}

const escapeText=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
async function localFile(url) {
  const res=await fetch(url);
  if (!res.ok) throw Error('Bundled font resources unavailable.');
  return res;
}
export async function pack(data,marks) {
  await loadFont();
  const font=await (await localFile(fontUrl)).blob();
  const embedded=await new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(reader.result);
    reader.onerror=reject;
    reader.readAsDataURL(font);
  });
  const license=await (await localFile(licenseUrl)).text();
  const html=data.blocks.map(({kind,text,figure},i)=>{
    const label=escapeText(text);
    if (kind==='break') return '<hr>';
    if (figure) {
      const full=picture(data,figure,false,1200);
      if (!full) return '<p>Figure unavailable</p>';
      const blank=picture(data,figure,true,1200);
      return '<figure><b>'+label+'</b><img alt="Recall diagram" src="'+blank.toDataURL()+'"><details><summary>Reveal labels</summary><img alt="Answer" src="'+full.toDataURL()+'"></details></figure>';
    }
    if (kind.startsWith('h')) return '<'+kind+'>'+label+'</'+kind+'><label><input type="checkbox" '+(marks.includes(i)?'checked':'')+'> Try again</label>';
    return '<p class="'+kind+'">'+label+'</p>';
  }).join('');
  const title='StudySync · Revision pack';
  const file=`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'">
<title>${title}</title><style>@font-face{font-family:StudyGujarati;src:url("${embedded}");font-weight:100 900}
body{font:18px/1.65 ${family};color:#162e29;background:white;max-width:760px;margin:auto;padding:5%;overflow-wrap:anywhere}
header,summary,label{color:#086358;font-weight:600}summary,label{cursor:pointer}figure,.quote,.code{padding:1em;margin:1em 0;background:#eff8f5;border-left:4px solid #086358}
h1,h2,h3{margin-bottom:0}img{display:block;max-width:100%;max-height:340px;margin:14px auto}hr{break-after:page;border:1px solid #d9eae3}small{display:block}figure{break-inside:avoid}pre{white-space:pre-wrap;font:12px sans-serif}</style>
<body><header>${title}</header><small>Offline copy · Saved marks are included. New ticks last for this viewing.</small>
${html}<details><summary>Font licence · Noto Sans Gujarati</summary><pre>${escapeText(license)}</pre></details></body></html>`;
  download(new Blob([file],{type:'text/html;charset=utf-8'}),'revision.html');
}
