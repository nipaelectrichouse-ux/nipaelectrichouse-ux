// ============================================================
// 🔧 APK POST-BUILD — Old Android WebView Compatibility
// ------------------------------------------------------------
// সমস্যা: বিল্ড করা JS-এ Turbopack runtime-এর একটি এক্সপ্রেশন
//   `?.` / `??` (Chrome 80+) ব্যবহার করে — পুরনো WebView-তে
//   সিনট্যাক্স এরর → JS একদমই চলে না → "লোড হচ্ছে..." এ আটকে যায়।
// এই স্ক্রিপ্ট (NEXT_EXPORT build-এর পরে চালানো হয়):
//   ১) turbopack-*.js-এর এক্সপ্রেশনটি ES5-এ রূপান্তর
//   ২) index.html-এর <head>-এ ইনলাইন boot-guard ঢোকায়:
//      • Object.hasOwn / replaceAll / .at() ইত্যাদি পলিফিল
//        (core-js chunk nomodule হওয়ায় আধুনিক-মাঝারি WebView-এ লোডই হয় না)
//      • ভিজিবল এরর রিপোর্টার — বুট ফেল করলে স্ক্রিনেই এরর + ফোনের
//        Chrome/WebView ভার্সন দেখায় (নীরব ইনফিনিট লোডিং নয়)
// সব কোড ES5 — যেকোনো WebView (2014+) চালাতে পারে।
// ============================================================
import { readFileSync, writeFileSync, readdirSync } from 'fs';
import { join } from 'path';

const OUT = process.env.OUT_DIR || 'out';

// ---------- ১) Turbopack runtime: ES2020 → ES5 ----------
const chunksDir = join(OUT, '_next', 'static', 'chunks');
const tpFile = readdirSync(chunksDir).find(f => f.startsWith('turbopack-') && f.endsWith('.js'));
if (!tpFile) {
  console.error('✗ turbopack runtime chunk not found — build layout changed?');
  process.exit(1);
}
const tpPath = join(chunksDir, tpFile);
let tp = readFileSync(tpPath, 'utf8');

const MODERN =
  'self.TURBOPACK_CHUNK_SUFFIX??document?.currentScript?.getAttribute?.("src")?.replace(/^(.*(?=\\?)|^.*$)/,"")';
const ES5 =
  '(function(){var s=self.TURBOPACK_CHUNK_SUFFIX;if(s!=null)return s;' +
  'var cs=document.currentScript;if(cs&&cs.getAttribute){var v=cs.getAttribute("src");' +
  'if(v!=null)return String(v).replace(/^(.*(?=\\?)|^.*$)/,"")}return null})()';

if (tp.includes(MODERN)) {
  tp = tp.replace(MODERN, ES5);
  writeFileSync(tpPath, tp);
  console.log(`✓ turbopack runtime patched → ${tpFile}`);
} else if (tp.includes('??') || /\?\./.test(tp)) {
  // নতুন Next ভার্সনে প্যাটার্ন বদলালে বিল্ড থামাও — যেন চোখে পড়ে
  console.error('✗ turbopack runtime has unknown ?? / ?. syntax — update this script!');
  process.exit(1);
} else {
  console.log('✓ turbopack runtime already clean');
}

// ---------- ২) index.html → inline boot-guard ----------
const indexPath = join(OUT, 'index.html');
let html = readFileSync(indexPath, 'utf8');

const GUARD = `<script>(function(){
"boot-guard";
if(!Object.hasOwn){Object.hasOwn=function(o,p){return Object.prototype.hasOwnProperty.call(o,p)}}
if(!String.prototype.replaceAll){String.prototype.replaceAll=function(a,b){return this.split(a).join(b)}}
function atShim(i){var L=this.length;i=Math.trunc(i)||0;i=i<0?L+i:i;if(i<0||i>=L)return undefined;return this[i]}
if(!Array.prototype.at){Array.prototype.at=atShim}
if(!String.prototype.at){String.prototype.at=atShim}
if(!Array.prototype.findLast){Array.prototype.findLast=function(cb,th){for(var i=this.length-1;i>=0;i--){if(cb.call(th,this[i],i,this))return this[i]}return undefined}}
if(!Array.prototype.findLastIndex){Array.prototype.findLastIndex=function(cb,th){for(var i=this.length-1;i>=0;i--){if(cb.call(th,this[i],i,this))return i}return -1}}
if(typeof window.structuredClone==="undefined"){window.structuredClone=function(v){return JSON.parse(JSON.stringify(v))}}
if(!Promise.any){Promise.any=function(ps){return new Promise(function(res,rej){var left=1,c=[];function step(i,p){p.then(function(v){if(left>0){left=0;res(v)}},function(e){c[i]=e;if(--left===0)rej(new Error("All promises rejected"))})}var a=[];for(var i=0;i<ps.length;i++)a.push(ps[i]);left=a.length;if(left===0){rej(new Error("All promises rejected"));return}for(var j=0;j<a.length;j++)step(j,a[j])})}}
/* --- Chrome 60-76 WebView পলিফিল (React/Next রানটাইম API) --- */
if(typeof globalThis==="undefined"){(function(){try{window.globalThis=window}catch(e){}})()}
if(!Object.fromEntries){Object.fromEntries=function(en){var o={};var it;try{it=typeof en[Symbol.iterator]!=="undefined"?en[Symbol.iterator]():null}catch(e){it=null}if(!it)return o;var k=it.next();while(!k.done){var pair=k.value;o[pair[0]]=pair[1];k=it.next()}return o}}
if(!Array.prototype.flat){Array.prototype.flat=function(d){d=d===undefined?1:Math.floor(d)||0;var out=[];function walk(a,dep){for(var i=0;i<a.length;i++){var v=a[i];if(Array.isArray(v)&&dep<d){walk(v,dep+1)}else{out.push(v)}}}walk(this,0);return out}}
if(!Array.prototype.flatMap){Array.prototype.flatMap=function(cb,th){var mapped=this.map(cb,th);return Array.prototype.flat.call(mapped,1)}}
if(!Promise.allSettled){Promise.allSettled=function(ps){return new Promise(function(res){var out=new Array(ps.length),left=ps.length;if(left===0)return res(out);function slot(i){ps[i].then(function(v){out[i]={status:"fulfilled",value:v};if(--left===0)res(out)},function(e){out[i]={status:"rejected",reason:e};if(--left===0)res(out)})}for(var j=0;j<ps.length;j++)slot(j)})}}
if(!Promise.prototype.finally){Promise.prototype.finally=function(cb){var P=this.constructor;return this.then(function(v){return P.resolve(cb()).then(function(){return v})},function(e){return P.resolve(cb()).then(function(){throw e})})}}
if(!String.prototype.trimStart){String.prototype.trimStart=function(){return this.replace(/^\\s+/,"")}}
if(!String.prototype.trimEnd){String.prototype.trimEnd=function(){return this.replace(/\\s+$/,"")}}
if(String.prototype.trimLeft&&!String.prototype.trimStart){String.prototype.trimStart=String.prototype.trimLeft}
if(String.prototype.trimRight&&!String.prototype.trimEnd){String.prototype.trimEnd=String.prototype.trimRight}
if(!String.prototype.matchAll){String.prototype.matchAll=function(re){var self=this,flags=String(re.flags)||(re.ignoreCase?"i":"")+(re.global?"g":"")+(re.multiline?"m":"")+(re.unicode?"u":"");var rx=new RegExp(re.source,flags+"g");var m,res=[];while((m=rx.exec(self))!==null){res.push(m);if(m[0]==="")rx.lastIndex++}return{next:function(){var v=res.shift();return{done:v===undefined,value:v}},[Symbol.iterator]:function(){return this}}}}
if(typeof queueMicrotask!=="function"){window.queueMicrotask=function(cb){Promise.resolve().then(cb)}}
if(!Array.prototype.includes&&String.prototype.includes){Array.prototype.includes=function(v){return this.indexOf(v)!==-1}}
if(!Symbol.asyncIterator){Symbol.asyncIterator=Symbol("Symbol.asyncIterator")}
window.__bootErrors=[];
window.onerror=function(msg,src,line,col,err){
  var d=document.getElementById("bootErrBox");
  if(!d){var box=document.querySelector(".login-box")||document.body;
    d=document.createElement("div");d.id="bootErrBox";
    d.style.cssText="margin-top:10px;padding:8px;background:#fef2f2;border:1px solid #dc2626;border-radius:8px;color:#b91c1c;font-size:11px;line-height:1.5;max-height:40%;overflow:auto;word-break:break-all;text-align:left";
    (box.parentNode||document.body).appendChild(d);}
  window.__bootErrors.push(String(msg));
  d.innerHTML="<b>&#9888; অ্যাপ লোড সমস্যা</b><br>"+String(msg).slice(0,200)+"<br><small>"+String(src||"")+" : "+String(line||"")+"</small><br><small>"+String(navigator.userAgent||"").slice(0,140)+"</small>";
  return false;
};
})();</script>`;

if (html.includes('bootErrBox')) {
  console.log('✓ boot-guard already injected');
} else {
  html = html.replace(/<head>/i, `<head>${GUARD}`);
  writeFileSync(indexPath, html);
  console.log('✓ boot-guard injected into index.html');
}

// ---------- ৩) শেষ যাচাই: ES2017 পার্স ----------
// (turbopack ছাড়া সব ফাইল ES2017 হওয়া উচিত; turbopack-ও প্যাচের পরে)
try {
  const { createRequire } = await import('module');
  const require = createRequire(process.cwd() + '/');
  const acorn = require('acorn');
  const { statSync: st, readFileSync: rf } = await import('fs');
  const walk = (dir, acc = []) => {
    for (const f of readdirSync(dir)) {
      const p = join(dir, f);
      if (st(p).isDirectory()) walk(p, acc);
      else if (p.endsWith('.js')) acc.push(p);
    }
    return acc;
  };
  let bad = 0;
  for (const f of walk(OUT)) {
    try { acorn.parse(rf(f, 'utf8'), { ecmaVersion: 2017 }); }
    catch (e) { console.error(`  ✗ ES2017 parse FAIL: ${f} — ${String(e.message).slice(0, 80)}`); bad++; }
  }
  if (bad > 0) { console.error(`✗ ${bad} files still fail ES2017 — old WebView may crash!`); process.exit(1); }
  console.log('✓ all JS files parse as ES2017 (old-WebView safe)');
} catch (e) {
  console.log('  (acorn not available — skipping final parse check:', e.message, ')');
}
console.log('🎉 APK post-build complete');
