import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {mountFilm} from './film.mjs';
import {mountWorkFilms} from './work-films.mjs';
import {buildDshPayload} from './dsh-payload.mjs';

// Written independently for this project. Reference repositories were studied for architecture only.
function setComposerWallpaperMask(win, frame, surfaces, alpha) {
  const layer = frame.getBoundingClientRect();
  if (!alpha || !layer.width || !layer.height) {
    frame.style.removeProperty('mask-image');
    return;
  }
  const cutouts = [];
  for (const surface of surfaces) {
    const bounds = surface.getBoundingClientRect();
    if (!bounds.width || !bounds.height || bounds.right <= layer.left || bounds.left >= layer.right ||
        bounds.bottom <= layer.top || bounds.top >= layer.bottom) continue;
    const computed = win.getComputedStyle(surface);
    const radius = parseFloat(computed.borderTopLeftRadius) || 0;
    const clip = '<rect x="' + (bounds.left-layer.left) + '" y="' + (bounds.top-layer.top) +
      '" width="' + bounds.width + '" height="' + bounds.height + '" rx="' + radius +
      '" fill="black" fill-opacity="' + alpha + '"/>';
    cutouts.push(clip);
  }
  if (!cutouts.length) {
    frame.style.removeProperty('mask-image');
    return;
  }
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + layer.width + ' ' + layer.height +
    '"><mask id="composer" maskUnits="userSpaceOnUse" x="0" y="0" width="' + layer.width +
    '" height="' + layer.height + '"><rect width="100%" height="100%" fill="white"/>' + cutouts.join('') +
    '</mask><rect width="100%" height="100%" fill="white" mask="url(#composer)"/></svg>';
  frame.style.maskImage = 'url("data:image/svg+xml,' + encodeURIComponent(svg) + '")';
  frame.style.maskSize = '100% 100%';
  frame.style.maskRepeat = 'no-repeat';
}

export function installSkin(win, mount, assets, config, mountVideo, mountWork, maskWallpaper) {
  if(win.top!==win)return {installed:false,reason:'not-top-window'};
  if(win.__bailiCodexSkin)return {installed:true,alreadyActive:true};
  const doc=win.document, root=doc.documentElement;
  if(!doc.body || !doc.querySelector('#root'))return {installed:false,reason:'main-window-not-ready'};
  const preferences = {
    getItem: key => win.localStorage.getItem('codex-background:' + key),
    setItem: (key, value) => win.localStorage.setItem('codex-background:' + key, value),
    removeItem: key => win.localStorage.removeItem('codex-background:' + key),
  };
  const requestedStrength=Number(config.backgroundStrength);
  let scene, wallpaper, wallpaperReady=false, workStarted=false, backgroundPaused=false, disposed=false, phase='loading', ready=false, presented=false, presentationTimer=0, failure='', strength=Math.max(0,Math.min(1,Number.isFinite(requestedStrength)?requestedStrength:.19));
  const original=root.getAttribute('data-baili-active');
  const previousFocus=doc.activeElement;
  const frame=doc.createElement('div'); frame.title='白璃 Codex 外观动画'; frame.id='baili-skin-frame';
  Object.assign(frame.style,{position:'fixed',inset:'0',width:'100%',height:'100%',border:'0',zIndex:'0',background:'#02050a',pointerEvents:'none'});
  const style=doc.createElement('style');
  style.id='baili-skin-style';
  // Backgrounds only. Never replace --color-text, app foreground, theme classes,
  // color-scheme or user accent colors. Portaled menus need the same surface vars.
  style.textContent=`html[data-baili-active] body{background:var(--baili-base,#030710)!important}
html[data-baili-active] #root{position:relative;z-index:1;background:transparent!important}
html[data-baili-active] :is([data-app-shell-frame],[data-app-shell-page-surface=true],#root>div){background:transparent!important}
html[data-baili-active],html[data-baili-active] :where(#root,[data-theme],[data-radix-popper-content-wrapper],[role=menu]){
--app-color-background-surface:var(--baili-shell,rgba(6,12,20,.16))!important;--app-color-background-surface-under:var(--baili-shell,rgba(6,12,20,.16))!important;
--color-token-bg-primary:var(--baili-shell,rgba(6,12,20,.16))!important;--color-token-main-surface-primary:var(--baili-shell,rgba(6,12,20,.16))!important;--chat-background-color:transparent!important;
--app-color-background-elevated-primary:var(--baili-panel,rgba(6,12,20,.32))!important;--app-color-background-elevated-primary-opaque:var(--baili-panel,rgba(6,12,20,.32))!important;
--app-color-background-elevated-secondary:var(--baili-panel,rgba(6,12,20,.32))!important;--app-color-background-elevated-secondary-opaque:var(--baili-panel,rgba(6,12,20,.32))!important;
--menu-background-color:var(--baili-panel,rgba(6,12,20,.32))!important;--composer-background-color:var(--baili-panel,rgba(6,12,20,.32))!important;
--color-background-composer-surface:var(--baili-panel,rgba(6,12,20,.32))!important;--app-shell-sidebar-popover-background:var(--baili-panel,rgba(6,12,20,.32))!important}
html[data-baili-active] :is([role=menu],[data-radix-menu-content],[data-radix-popover-content],#root form:has([contenteditable=true]),#root form:has(textarea)){
background:var(--baili-panel,rgba(6,12,20,.32))!important;backdrop-filter:blur(12px)}
html[data-baili-active] #root :is(textarea,[contenteditable=true]){background:transparent!important}
html[data-baili-active] #root :is(pre,[role=dialog]){background-color:var(--baili-readable,rgba(6,12,20,.85))!important}
#baili-controls{position:fixed;right:18px;bottom:18px;z-index:2147483646;max-height:90vh;overflow-y:auto;font:12px 'Segoe UI','Microsoft YaHei',sans-serif;color:var(--baili-text,#d0e1ef)}
#baili-controls button{cursor:pointer;font:inherit;border:1px solid var(--baili-border,#516e83);border-radius:6px;background:var(--baili-button,#102233);color:var(--baili-text,#d0e1ef);padding:8px 10px}
#baili-settings{width:280px;padding:14px;margin-bottom:8px;background:var(--baili-panel,#091421);border:1px solid #456077;border-radius:8px;box-shadow:0 8px 30px #0007}
#baili-settings[hidden]{display:none}#baili-settings p{margin:0 0 12px;line-height:1.5;color:var(--baili-muted,var(--baili-text,#95aec0))}
#baili-settings label{display:flex;gap:8px;align-items:center;margin-bottom:12px}#baili-settings input[type=range]{width:140px;accent-color:#9cdaff}
#baili-settings div{display:flex;gap:6px;flex-wrap:wrap}#baili-controls button:focus-visible,#baili-controls input:focus-visible{outline:2px solid #9cdaff;outline-offset:3px}`;
  style.textContent=style.textContent.slice(style.textContent.indexOf('#baili-controls'));
  style.textContent+='\n#baili-media{width:360px;max-height:70vh;overflow:auto;padding:14px;margin-bottom:8px;background:var(--baili-panel,#091421);border:1px solid var(--baili-border,#456077);border-radius:8px;box-shadow:0 8px 30px #0007}#baili-media[hidden]{display:none}#baili-media h3{margin:0 0 10px;font-size:18px}#baili-media .media-toolbar{display:flex;gap:6px;margin-bottom:8px}#baili-media .media-toolbar input{flex:1;min-width:0;background:rgba(4,10,20,.5);border:1px solid var(--baili-border,#456077);color:var(--baili-text,#d0e1ef);padding:7px;border-radius:6px}#baili-media .music-player{padding:10px 0;border-top:1px solid var(--baili-border,#456077);margin-top:10px}#baili-media .music-title{font-size:16px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}#baili-media .music-subtitle{font-size:11px;opacity:.72;margin-top:3px}#baili-media .music-controls{display:flex;align-items:center;gap:8px;margin:8px 0}#baili-media .music-controls button{min-width:34px}#baili-media .music-controls #baili-music-play{border-radius:50%;width:42px;height:42px;background:#579fc0;color:white}#baili-media .music-time{display:flex;align-items:center;gap:6px;font-size:11px;opacity:.75}#baili-media .media-row{display:flex;gap:6px;align-items:center;margin:8px 0}#baili-media input[type=range]{flex:1}#baili-music-volume,#baili-bg-volume{appearance:none;height:7px;border-radius:7px;background:linear-gradient(90deg,#9b6cff 0 var(--progress,80%),#263344 var(--progress,80%) 100%);outline:none}#baili-music-volume::-webkit-slider-thumb,#baili-bg-volume::-webkit-slider-thumb{appearance:none;width:15px;height:15px;border-radius:50%;background:#b58cff;border:2px solid #eee2ff;box-shadow:0 0 8px #9b6cff88}#baili-music-volume::-moz-range-thumb,#baili-bg-volume::-moz-range-thumb{width:15px;height:15px;border-radius:50%;background:#b58cff;border:2px solid #eee2ff}#baili-music-progress{appearance:none;height:7px;border-radius:7px;background:linear-gradient(90deg,#e35555 0 var(--progress,0%),#263344 var(--progress,0%) 100%);outline:none}#baili-music-progress::-webkit-slider-thumb{appearance:none;width:15px;height:15px;border-radius:50%;background:#ef6a6a;border:2px solid #ffd0d0;box-shadow:0 0 8px #e3555566}#baili-music-progress::-moz-range-thumb{width:15px;height:15px;border-radius:50%;background:#ef6a6a;border:2px solid #ffd0d0}#baili-media .media-list{display:grid;grid-template-columns:1fr 1fr;gap:6px;max-height:180px;overflow:auto}#baili-media .media-item{padding:7px;border:1px solid var(--baili-border,#456077);border-radius:6px;cursor:pointer;overflow:hidden}#baili-media .media-item.active{outline:2px solid #9cdaff}#baili-media .media-item img{width:100%;height:105px;object-fit:cover;border-radius:5px}#baili-media .media-video{height:105px;border-radius:5px;background:linear-gradient(135deg,#15263c,#314e6b);display:grid;place-items:center;color:#b7d8ea;font-size:22px}#baili-media .media-item strong{display:block;margin-top:6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}#baili-media .media-item small{display:block;margin-top:4px}#baili-media small{opacity:.82;color:var(--baili-muted,var(--baili-text,#b7c8d8))}';
  const controls=doc.createElement('div');controls.id='baili-controls';
  controls.innerHTML='<section id="baili-settings" hidden aria-label="白璃外观设置"><p>Codex Background · 本机外观设置<br>恢复外观后，完全退出 GPT 才会关闭本机调试端口。</p><label>背景强度 <input type="range" min="0" max="100" step="1" aria-label="背景强度"><output></output></label><label>壁纸内容 <select aria-label="壁纸内容"><option value="steady">角色＋标题持续动态</option></select></label><label>明暗模式 <select aria-label="明暗模式"><option value="dark">暗色</option><option value="light">亮色</option><option value="auto">跟随系统</option></select></label><label>浏览器透明度 <input type=range min=10 max=100 step=1 value=24 aria-label="右侧浏览器透明度"><output>24%</output></label><label><input type="checkbox" aria-label="减少动态效果">减少动态效果</label><div><button type="button" data-action="replay">重播</button><button type="button" data-action="pause">暂停背景</button><button type="button" data-action="restore">恢复原外观</button><button type="button" data-action="reset-default">恢复白璃默认</button></div></section><section id="baili-media" hidden aria-label="白璃素材库"><h3>素材库</h3><div class="media-toolbar"><input id="baili-media-search" placeholder="搜索素材名称" aria-label="搜索素材名称"><select id="baili-media-sort" aria-label="素材排序"><option value="name">名称</option><option value="recent">最近使用</option><option value="type">类型</option></select></div><div class="media-row"><button type="button" id="baili-bg-add">添加背景</button><button type="button" id="baili-bg-sound" title="背景视频声音">🔇</button><input id="baili-bg-volume" type="range" min="0" max="100" value="50" aria-label="背景视频音量"><span id="baili-bg-volume-label">50%</span><input id="baili-bg-files" type="file" accept="image/*,video/*" multiple hidden></div><div class="media-row"><button type="button" id="baili-music-add">添加音乐</button><input id="baili-music-files" type="file" accept="audio/*" multiple hidden></div><div id="baili-bg-list" class="media-list" aria-label="背景列表"></div><div class="music-player"><div class="music-title" id="baili-music-title">未选择音乐</div><div class="music-subtitle" id="baili-music-subtitle">本地音乐</div><div class="music-time"><span id="baili-music-current">0:00</span><input id="baili-music-progress" type="range" min="0" max="1000" value="0" step="1" aria-label="音乐进度"><span id="baili-music-total">0:00</span></div><div class="music-controls"><button type="button" id="baili-music-prev" title="上一首">⏮</button><button type="button" id="baili-music-play" title="播放">▶</button><button type="button" id="baili-music-next" title="下一首">⏭</button><button type="button" id="baili-music-mode" title="顺序播放">⇆</button><span class="music-volume">🔊 <input id="baili-music-volume" type="range" min="0" max="100" value="80" aria-label="音乐音量"><output id="baili-music-volume-label">80%</output></span></div></div><div class="media-row" hidden><button type="button" id="baili-music-play-old">播放</button><button type="button" id="baili-music-prev-old">上一首</button><button type="button" id="baili-music-next-old">下一首</button><select id="baili-music-mode-old" aria-label="音乐播放模式"><option value="order">顺序</option><option value="loop">循环</option><option value="shuffle">随机</option></select></div><div class="media-row" hidden><span id="baili-music-current-old">0:00</span><input id="baili-music-progress-old" type="range" min="0" max="1000" value="0" step="1" aria-label="旧版音乐进度"><span id="baili-music-total-old">0:00</span></div><div id="baili-music-list" class="media-list" aria-label="音乐列表"></div><audio id="baili-audio" preload="metadata"></audio></section><button type="button" id="baili-toggle" aria-expanded="false">白璃 · 设置</button><button type="button" id="baili-skip" style="margin-left:6px">跳过动画</button>';
  const panel=controls.querySelector('#baili-settings'), toggle=controls.querySelector('#baili-toggle'), skip=controls.querySelector('#baili-skip'), appearance=controls.querySelector('select[aria-label="明暗模式"]'), browserOpacity=controls.querySelector('input[aria-label="右侧浏览器透明度"]'), browserOpacityOutput=browserOpacity.nextElementSibling;
  const appearanceKey='baili-appearance-mode-v1';appearance.value=preferences.getItem(appearanceKey)||'dark';
  const mediaPanel=controls.querySelector('#baili-media'), mediaToggle=doc.createElement('button'), bgFiles=controls.querySelector('#baili-bg-files'), musicFiles=controls.querySelector('#baili-music-files'), bgList=controls.querySelector('#baili-bg-list'), musicList=controls.querySelector('#baili-music-list'), audio=controls.querySelector('#baili-audio'), musicProgress=controls.querySelector('#baili-music-progress'), musicCurrent=controls.querySelector('#baili-music-current'), musicTotal=controls.querySelector('#baili-music-total'), musicPlay=controls.querySelector('#baili-music-play'), musicPrev=controls.querySelector('#baili-music-prev'), musicNext=controls.querySelector('#baili-music-next'), musicMode=controls.querySelector('#baili-music-mode'), musicVolume=controls.querySelector('#baili-music-volume'), musicVolumeLabel=controls.querySelector('#baili-music-volume-label'), bgSound=controls.querySelector('#baili-bg-sound'), bgVolume=controls.querySelector('#baili-bg-volume'), bgVolumeLabel=controls.querySelector('#baili-bg-volume-label');
  const mediaSearch=controls.querySelector('#baili-media-search'), mediaSort=controls.querySelector('#baili-media-sort'), musicTitle=controls.querySelector('#baili-music-title'), musicSubtitle=controls.querySelector('#baili-music-subtitle'); mediaToggle.type='button';mediaToggle.textContent='素材库';mediaToggle.setAttribute('aria-expanded','false');controls.querySelector('#baili-toggle').after(mediaToggle);
  const slider=controls.querySelector('input[type=range]'), output=controls.querySelector('output'), reduce=controls.querySelector('input[type=checkbox]');
  const defaultBackgroundId = 'builtin-wynneceles';
  const bgItems = [
    {id:defaultBackgroundId,name:'淡紫龙娘 · 默认壁纸',kind:'builtin',url:assets.wynneLoop,bytes:0,builtin:true},
    {id:'builtin-wynneceles-sword',name:'淡紫龙娘 · 拔剑壁纸',kind:'builtin',url:assets.wynneSwordLoop,bytes:0,builtin:true},
    {id:'builtin-baili',name:'白璃 · 原版壁纸',kind:'builtin',url:assets.video,bytes:0,builtin:true},
  ];
  const musicItems=[]; let currentBg=config.nativePreset==='baili'?2:config.nativePreset==='wynneceles-sword'?1:0,currentMusic=0;
  const selectionKey='baili-last-work-background-v1';
  let wantedBg=preferences.getItem(selectionKey);
  const known=bgItems.findIndex(x=>x.id===wantedBg);
  if(known>=0)currentBg=known;
  function selectBackground(i){
    if(!bgItems[i])return;
    wantedBg=bgItems[i].id;
    preferences.setItem(selectionKey,wantedBg);
    return useBg(i);
  }
  const mediaDB=(()=>{let p;const open=()=>p||(p=new Promise((res,rej)=>{const r=win.indexedDB?.open('codex-background-media-library',1);if(!r){rej(new Error('IndexedDB unavailable'));return;}r.onupgradeneeded=()=>{r.result.createObjectStore('media',{keyPath:'id'});};r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error);}));return {async put(v){const db=await open();return new Promise((res,rej)=>{const t=db.transaction('media','readwrite');t.objectStore('media').put(v);t.oncomplete=res;t.onerror=()=>rej(t.error);});},async remove(id){const db=await open();return new Promise((res,rej)=>{const t=db.transaction('media','readwrite');t.objectStore('media').delete(id);t.oncomplete=res;t.onerror=()=>rej(t.error);t.onabort=()=>rej(t.error);});},async all(){const db=await open();return new Promise((res,rej)=>{const t=db.transaction('media');const q=t.objectStore('media').getAll();q.onsuccess=()=>res(q.result||[]);q.onerror=()=>rej(q.error);});}}})();
  const customBg=doc.createElement('video'); customBg.muted=true;customBg.defaultMuted=true;customBg.setAttribute('muted','');customBg.volume=.5;customBg.loop=true;customBg.playsInline=true;customBg.style.cssText='position:absolute;inset:0;width:100%;height:100%;object-fit:cover;pointer-events:none;z-index:3;display:none'; frame.appendChild(customBg);
  const customImg=doc.createElement('img');customImg.style.cssText=customBg.style.cssText;customImg.style.display='none';frame.appendChild(customImg);
  const fmt=t=>{if(!Number.isFinite(t))return '0:00';return Math.floor(t/60)+':'+String(Math.floor(t%60)).padStart(2,'0')};
  async function makeThumb(x){if(x.kind==='image'){x.thumb=x.url;return x;}if(x.thumb)return x;try{const v=doc.createElement('video');v.muted=true;v.defaultMuted=true;v.src=x.silentUrl||x.url;v.preload='metadata';await new Promise((res,rej)=>{v.onloadeddata=res;v.onerror=rej;});v.currentTime=Math.min(.2,v.duration||.2);await new Promise(res=>{v.onseeked=res;setTimeout(res,400);});const canvas=doc.createElement('canvas');canvas.width=480;canvas.height=270;canvas.getContext('2d').drawImage(v,0,0,canvas.width,canvas.height);x.thumb=canvas.toDataURL('image/jpeg',.78);return x;}catch{return x;}}
  const safeName=n=>String(n).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;', '"':'&quot;',"'":'&#39;'})[c]);
  function renderMedia(){const q=(mediaSearch?.value||'').toLowerCase();const bs=bgItems.map((x,i)=>({x,i})).filter(y=>y.x.name.toLowerCase().includes(q));const ms=musicItems.map((x,i)=>({x,i})).filter(y=>y.x.name.toLowerCase().includes(q));bgList.innerHTML=bs.map(({x,i})=>`<div class="media-item ${i===currentBg?'active':''}" data-bg="${i}">${x.thumb?`<img src="${x.thumb}">`:'<div class="media-video">视频</div>'}<strong>${safeName(x.name)}</strong><small>${x.kind==='image'?'图片':'视频'} · ${x.bytes?Math.ceil(x.bytes/1024)+'KB':''}</small></div>`).join('');musicList.innerHTML=ms.map(({x,i})=>`<div class="media-item ${i===currentMusic?'active':''}" data-music="${i}"><strong>${safeName(x.name)}</strong><small>音乐 · ${x.bytes?Math.ceil(x.bytes/1024)+'KB':''}</small></div>`).join('');}
  let backgroundRequest=0;
  async function silentVideo(original){
    const bytes=new Uint8Array(await original.arrayBuffer()), dv=new DataView(bytes.buffer);
    const type=p=>String.fromCharCode(...bytes.subarray(p+4,p+8));
    function boxes(start,end){const out=[];for(let p=start;p<end;){if(p+8>end)throw Error('视频容器不完整');let n=dv.getUint32(p),h=8;if(n===1){if(p+16>end)throw Error('视频容器不完整');n=Number(dv.getBigUint64(p+8));h=16;}if(n===0)n=end-p;if(n<h||p+n>end)throw Error('不支持的视频容器');out.push({p,end:p+n,h,t:type(p)});p+=n;}return out;}
    const top=boxes(0,bytes.length),moov=top.find(b=>b.t==='moov');
    if(!moov)throw Error('无音轨背景目前支持 MP4/MOV，请先转换此视频格式');
    const tracks=boxes(moov.p+moov.h,moov.end).filter(b=>b.t==='trak');let video=false;
    const free=b=>bytes.set([102,114,101,101],b.p+4);
    for(const track of tracks){const mdia=boxes(track.p+track.h,track.end).find(b=>b.t==='mdia');if(!mdia)throw Error('缺少媒体信息');const handler=boxes(mdia.p+mdia.h,mdia.end).find(b=>b.t==='hdlr');if(!handler||handler.p+handler.h+12>handler.end)throw Error('缺少轨道类型');const kind=String.fromCharCode(...bytes.subarray(handler.p+handler.h+8,handler.p+handler.h+12));if(kind==='vide')video=true;else free(track);}
    if(!video)throw Error('文件没有视频轨道');
    // Preserve all byte offsets: disabled tracks become same-size free boxes.
    // Fragmented files require a full remux; never silently play the original.
    if(top.some(b=>b.t==='moof'))throw Error('分段 MP4 请先转换为普通 MP4 后导入');
    return new win.Blob([bytes],{type:'video/mp4'});
  }
  async function ensureSilent(x){if(x.builtin){
      if(!x.silentUrl){
        const encoded=x.url.slice(x.url.indexOf(',')+1), parts=[];
        for(let offset=0;offset<encoded.length;offset+=262144){
          parts.push(Uint8Array.from(win.atob(encoded.slice(offset,offset+262144)),c=>c.charCodeAt(0)));
        }
        x.silentUrl=win.URL.createObjectURL(new win.Blob(parts,{type:'video/mp4'}));
      }
      return x.silentUrl;
    }if(x.silentUrl)return x.silentUrl;if(!x.silentBlob){x.silentBlob=await silentVideo(x.blob||await (await fetch(x.url)).blob());if(!x.builtin)await mediaDB.put({...x,url:undefined,silentUrl:undefined});}x.silentUrl=win.URL.createObjectURL(x.silentBlob);return x.silentUrl;}
  async function useBg(i){if(!bgItems[i])return;const request=++backgroundRequest;currentBg=i;const x=bgItems[i];customBg.pause();customBg.muted=true;bgSound.textContent='🔇';bgSound.setAttribute('aria-pressed','false');customBg.style.display='none';customImg.style.display='none';renderMedia();if(phase!=='background')return;
    try {const url=x.kind==='image'?x.url:await ensureSilent(x);if(request!==backgroundRequest||disposed)return;frame.style.display='block';frame.hidden=false;if(x.kind==='image'){customImg.src=url;customImg.style.display='block';}else{customBg.src=url;customBg.style.display='block';await customBg.play();}}catch(e){bgSound.title=e.message;bgSound.textContent='⚠';console.error('白璃无声背景:',e.message);}
  }
  function loadMusic(i,play=true){if(!musicItems[i])return;currentMusic=i;musicTitle.textContent=musicItems[i].name;musicSubtitle.textContent=musicItems[i].type||'本地音乐';audio.pause();musicPlay.textContent='▶';audio.src=musicItems[i].url;audio.load();renderMedia();if(play){void backgroundSound(false);customBg.muted=true;bgSound.textContent='🔇';audio.play().catch(()=>{});}}
  async function restoreMedia(){
    try{
      const records=await mediaDB.all();
      if(disposed)return;
      for(const x of records){
        x.url=URL.createObjectURL(x.blob);
        if(x.silentBlob)x.silentUrl=URL.createObjectURL(x.silentBlob);
        (x.kind==='music'?musicItems:bgItems).push(x);
      }
      const i=bgItems.findIndex(x=>x.id===wantedBg);
      if(i>=0 && i!==currentBg)await useBg(i);
      renderMedia();
      for(const x of bgItems.filter(x=>!x.builtin&&!x.thumb)){if(disposed)return;await makeThumb(x);renderMedia();}
    }catch(e){console.error('素材库恢复失败',e);}
  }
  bgFiles.onchange=async()=>{for(const f of bgFiles.files){const x={id:'bg-'+Date.now()+'-'+Math.random(),name:f.name,bytes:f.size,type:f.type,kind:f.type.startsWith('image/')?'image':'video',blob:f, url:URL.createObjectURL(f)};if(x.kind==='video'){try{await ensureSilent(x);}catch(e){bgSound.title=e.message;bgSound.textContent='⚠';continue;}}await makeThumb(x);bgItems.push(x);await mediaDB.put(x);}if(bgItems.length===1)useBg(0);renderMedia();};
  mediaSearch.oninput=renderMedia;mediaSort.onchange=renderMedia;musicFiles.onchange=async()=>{for(const f of musicFiles.files){const x={id:'music-'+Date.now()+'-'+Math.random(),name:f.name,bytes:f.size,type:f.type,kind:'music',blob:f,url:URL.createObjectURL(f)};musicItems.push(x);await mediaDB.put(x);}if(musicItems.length===1)loadMusic(0,false);renderMedia();};
  controls.querySelector('#baili-bg-add').onclick=()=>bgFiles.click();bgVolume.oninput=()=>{customBg.volume=Number(bgVolume.value)/100;bgVolume.style.setProperty('--progress',bgVolume.value+'%');bgVolumeLabel.textContent=bgVolume.value+'%';};bgVolume.oninput();async function backgroundSound(on){const x=bgItems[currentBg];if(!x||x.kind==='image'||phase!=='background')return;const request=++backgroundRequest;const at=customBg.currentTime;customBg.pause();customBg.muted=true;try{const url=on&&!x.builtin?x.url:await ensureSilent(x);if(request!==backgroundRequest||disposed)return;customBg.src=url;customBg.onloadedmetadata=()=>{if(request===backgroundRequest&&Number.isFinite(customBg.duration))customBg.currentTime=Math.min(at,Math.max(0,customBg.duration-.05));};if(on){audio.pause();musicPlay.textContent='▶';}customBg.muted=!on;bgSound.textContent=on?'🔊':'🔇';bgSound.setAttribute('aria-pressed',String(on));await customBg.play();}catch(e){bgSound.title=e.message;}}bgSound.onclick=()=>backgroundSound(customBg.muted);controls.querySelector('#baili-music-add').onclick=()=>musicFiles.click();bgList.onclick=e=>{const n=e.target.closest('[data-bg]');if(n)selectBackground(Number(n.dataset.bg));};musicList.onclick=e=>{const n=e.target.closest('[data-music]');if(n)loadMusic(Number(n.dataset.music),false);};mediaToggle.onclick=()=>{mediaPanel.hidden=!mediaPanel.hidden;if(!mediaPanel.hidden){panel.hidden=true;toggle.setAttribute('aria-expanded','false');}mediaToggle.setAttribute('aria-expanded',String(!mediaPanel.hidden));};
  musicPlay.onclick=()=>{if(audio.paused){void backgroundSound(false);customBg.muted=true;bgSound.textContent='🔇';audio.play().catch(()=>{});musicPlay.textContent='❚❚';}else{audio.pause();musicPlay.textContent='▶';}};musicVolume.oninput=()=>{audio.volume=Number(musicVolume.value)/100;musicVolume.style.setProperty('--progress',musicVolume.value+'%');musicVolumeLabel.textContent=musicVolume.value+'%';};musicVolume.oninput();musicPrev.onclick=()=>loadMusic((currentMusic-1+musicItems.length)%musicItems.length);musicNext.onclick=()=>loadMusic(musicMode.dataset.mode==='shuffle'?Math.floor(Math.random()*musicItems.length):(currentMusic+1)%musicItems.length);musicMode.dataset.mode='order';musicMode.onclick=()=>{const modes=[['order','⇆','顺序播放'],['loop','↻','循环播放'],['shuffle','🔀','随机播放']];const i=modes.findIndex(x=>x[0]===musicMode.dataset.mode);const n=modes[(i+1)%modes.length];musicMode.dataset.mode=n[0];musicMode.textContent=n[1];musicMode.title=n[2];};audio.ontimeupdate=()=>{musicProgress.value=audio.duration?String(Math.round(audio.currentTime/audio.duration*1000)):'0';musicProgress.style.setProperty('--progress',audio.duration?String(audio.currentTime/audio.duration*100)+'%':'0%');musicCurrent.textContent=fmt(audio.currentTime);musicTotal.textContent=fmt(audio.duration);};musicProgress.oninput=()=>{if(audio.duration){audio.currentTime=Number(musicProgress.value)/1000*audio.duration;musicProgress.style.setProperty('--progress',String(Number(musicProgress.value)/10)+'%');}};audio.onended=()=>{if(musicMode.dataset.mode==='loop'){audio.currentTime=0;audio.play();}else if(musicItems.length>1)musicNext.click();};restoreMedia();
  function applyAppearance(){
    const mode=appearance.value==='auto'?(win.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'):appearance.value;
    const dark=mode==='dark';
    controls.style.setProperty('--baili-panel',dark?'rgba(7,13,24,.94)':'rgba(245,248,252,.94)');
    controls.style.setProperty('--baili-button',dark?'#102233':'#eaf1f7');
    controls.style.setProperty('--baili-border',dark?'#516e83':'#8aa4b8');
    controls.style.setProperty('--baili-text',dark?'#d0e1ef':'#172738');controls.style.setProperty('--baili-muted',dark?'#95aec0':'#344b60');
    frame.style.filter=dark?'brightness(.78) saturate(1.08)':'brightness(1.08) saturate(.92)';
  }
  appearance.onchange=()=>{preferences.setItem(appearanceKey,appearance.value);applyAppearance();syncTheme();};applyAppearance();
  function restoreDefault(){customBg.pause();customBg.style.display='none';customImg.style.display='none';scene?.pause(true);wallpaper?.pause(true);scene?.show(false);wallpaper?.show(false);currentBg=0;wantedBg=bgItems[0].id;preferences.setItem(selectionKey,wantedBg);frame.style.filter='brightness(1) saturate(1)';frame.style.display='none';frame.hidden=true;appearance.value='light';preferences.setItem(appearanceKey,'light');applyAppearance();syncTheme();browserOpacity.value='100';applyBrowserOpacity();slider.value='19';setStrength(.19);mediaPanel.hidden=true;panel.hidden=false;toggle.setAttribute('aria-expanded','true');renderMedia();}
  controls.querySelector('[data-action=restore]').onclick=restoreDefault;
  controls.querySelector('[data-action=reset-default]').onclick=restoreDefault;
  function applyBrowserOpacity(){
    const value=Math.max(10,Math.min(100,Number(browserOpacity.value)||24));
    browserOpacityOutput.textContent=value+'%';
    doc.querySelectorAll('webview').forEach(view=>{view.style.opacity=String(value/100);view.style.backgroundColor='transparent';});
  }
  browserOpacity.oninput=applyBrowserOpacity;applyBrowserOpacity();

  slider.value=String(Math.round(strength*100));output.textContent=slider.value+'%';reduce.checked=!!config.reduceMotion||win.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const soundLabel=doc.createElement('label'),sound=doc.createElement('input');sound.type='checkbox';sound.setAttribute('aria-label','启用启动音乐');soundLabel.append(sound,'启用启动音乐（点击后重播生效）');panel.insertBefore(soundLabel,panel.querySelector('div'));sound.onchange=()=>scene?.sound(sound.checked);
  const cycleLabel=controls.querySelector('select').parentElement;cycleLabel.textContent='工作背景：1.5 秒文字渐隐后，无文字 16 秒静音循环';
  const opacityLabel=doc.createElement('label'),opacitySlider=doc.createElement('input'),opacityOutput=doc.createElement('output');opacitySlider.type='range';opacitySlider.min='0';opacitySlider.max='100';opacitySlider.step='1';opacitySlider.setAttribute('aria-label','菜单透明度');opacitySlider.value=preferences.getItem('baili-menu-alpha-v1')||String(Math.round((Number(config.panelOpacity)||.24)*100));opacityLabel.append('菜单透明度 ',opacitySlider,opacityOutput);panel.insertBefore(opacityLabel,panel.querySelector('div'));
  const panelBorderKey='baili-panel-border-alpha-v1', fontColorKey='baili-panel-font-color-v1', sidebarAlphaKey='baili-sidebar-alpha-v1';
  const panelBgKey='baili-panel-background-color-v1',panelBgAlphaKey='baili-panel-background-alpha-v1',contentAlphaKey='baili-panel-content-alpha-v1',blurKey='baili-panel-blur-v1',borderColorKey='baili-panel-border-color-v1',accentKey='baili-panel-accent-color-v1',glowKey='baili-panel-glow-v1',borderWidthKey='baili-panel-border-width-v1',fontSizeKey='baili-panel-font-size-v1';
  const borderLabel=doc.createElement('label'),borderSlider=doc.createElement('input'),borderOutput=doc.createElement('output');borderSlider.type='range';borderSlider.min='0';borderSlider.max='100';borderSlider.step='1';borderSlider.value=preferences.getItem(panelBorderKey)||'24';borderSlider.setAttribute('aria-label','窗口边框透明度');borderLabel.append('窗口边框透明度 ',borderSlider,borderOutput);panel.insertBefore(borderLabel,panel.querySelector('div'));
  const fontLabel=doc.createElement('label'),fontColor=doc.createElement('input'),fontReset=doc.createElement('button');fontColor.type='color';fontColor.value=preferences.getItem(fontColorKey)||'#f1f2fa';fontColor.setAttribute('aria-label','界面字体颜色');fontReset.type='button';fontReset.className='bui-color-reset';fontReset.textContent='跟随风格';fontLabel.append('界面字体颜色 ',fontColor,fontReset);panel.insertBefore(fontLabel,panel.querySelector('div'));
  const sidebarLabel=doc.createElement('label'),sidebarSlider=doc.createElement('input'),sidebarOutput=doc.createElement('output');sidebarSlider.type='range';sidebarSlider.min='0';sidebarSlider.max='100';sidebarSlider.step='1';sidebarSlider.value=preferences.getItem(sidebarAlphaKey)||'22';sidebarSlider.setAttribute('aria-label','左侧菜单透明度');sidebarLabel.append('左侧菜单透明度 ',sidebarSlider,sidebarOutput);panel.insertBefore(sidebarLabel,panel.querySelector('div'));
  const makeRangeSetting=(label,aria,key,min,max,value,suffix='%')=>{const row=doc.createElement('label'),input=doc.createElement('input'),out=doc.createElement('output');input.type='range';input.min=min;input.max=max;input.step='1';input.value=preferences.getItem(key)||value;input.setAttribute('aria-label',aria);out.dataset.suffix=suffix;row.append(label+' ',input,out);panel.insertBefore(row,panel.querySelector('div'));return [input,out];};
  const makeColorSetting=(label,aria,key,value)=>{const row=doc.createElement('label'),input=doc.createElement('input'),reset=doc.createElement('button');input.type='color';input.value=preferences.getItem(key)||value;input.setAttribute('aria-label',aria);reset.type='button';reset.className='bui-color-reset';reset.textContent='默认';reset.onclick=()=>{preferences.removeItem(key);input.value=value;applyInterfacePreferences();};row.append(label+' ',input,reset);panel.insertBefore(row,panel.querySelector('div'));return input;};
  const panelBgColor=makeColorSetting('窗口背景颜色','窗口背景颜色',panelBgKey,'#141722');
  const [panelBgAlpha,panelBgAlphaOutput]=makeRangeSetting('窗口背景透明度','窗口背景透明度',panelBgAlphaKey,'20','100','94');
  const [contentAlpha,contentAlphaOutput]=makeRangeSetting('内容透明度','内容透明度',contentAlphaKey,'20','100','100');
  const [glassBlur,glassBlurOutput]=makeRangeSetting('玻璃模糊','玻璃模糊',blurKey,'0','50','30','px');
  const borderColor=makeColorSetting('边框颜色','边框颜色',borderColorKey,'#dae1ff');
  const accentColor=makeColorSetting('流光颜色','流光颜色',accentKey,'#b5a7ff');
  const [glowStrength,glowOutput]=makeRangeSetting('流光强度','流光强度',glowKey,'0','100','34');
  const [borderWidth,borderWidthOutput]=makeRangeSetting('边框大小','边框大小',borderWidthKey,'0','4','1','px');
  const [fontSize,fontSizeOutput]=makeRangeSetting('文字大小','文字大小',fontSizeKey,'80','130','100','%');
  const [inputAlpha,inputAlphaOutput]=makeRangeSetting('输入框不透明度','输入框不透明度','baili-input-alpha-v1','0','100','24');
  const inputToneKey='baili-input-tone-v1';
  const inputToneLabel=doc.createElement('label');
  const inputTone=doc.createElement('select');
  inputTone.setAttribute('aria-label','输入框底色');
  for (const [value,title] of [['white','白色'],['theme','跟随明暗']]) {
    const option=doc.createElement('option');
    option.value=value;
    option.textContent=title;
    inputTone.append(option);
  }
  inputTone.value=preferences.getItem(inputToneKey)==='theme'?'theme':'white';
  inputToneLabel.append('输入框底色 ',inputTone);
  panel.insertBefore(inputToneLabel,panel.querySelector('div'));
  inputTone.onchange=()=>{preferences.setItem(inputToneKey,inputTone.value);syncTheme();};
  const [inputBlur,inputBlurOutput]=makeRangeSetting('输入框玻璃强度','输入框玻璃强度','baili-input-blur-v1','0','100','45','%');
  const [menuBlur,menuBlurOutput]=makeRangeSetting('左侧菜单玻璃','左侧菜单玻璃','baili-menu-blur-v1','0','100','35','%');
  const hexRgb=value=>{const hex=String(value).replace('#','');return [0,2,4].map(i=>parseInt(hex.slice(i,i+2),16)||0);};
  function applyInterfacePreferences(){
    const soft=controls.dataset.uiStyle==='soft',border=Number(borderSlider.value)/100,custom=preferences.getItem(fontColorKey),font=custom|| (soft?'#342b44':'#f1f2fa');
    const bg=hexRgb(panelBgColor.value),line=hexRgb(borderColor.value),alpha=Number(panelBgAlpha.value)/100,content=Number(contentAlpha.value)/100,glow=Number(glowStrength.value)/100;
    controls.style.setProperty('--ui-bg',`rgba(${bg.join(',')},${alpha})`);controls.style.setProperty('--ui-card',`rgba(255,255,255,${(soft ? .85 : .055)*content})`);controls.style.setProperty('--ui-hover',`rgba(255,255,255,${(soft ? .92 : .1)*content})`);controls.style.setProperty('--ui-header',`rgba(${bg.join(',')},${Math.min(1,alpha+.02)})`);
    controls.style.setProperty('--ui-line',`rgba(${line.join(',')},${border})`);controls.style.setProperty('--ui-text',font);controls.style.setProperty('--ui-accent',accentColor.value);controls.style.setProperty('--ui-blur',glassBlur.value+'px');controls.style.setProperty('--ui-glow',String(glow));controls.style.setProperty('--ui-border-width',borderWidth.value+'px');controls.style.setProperty('--ui-font-scale',String(Number(fontSize.value)/100));fontColor.value=font;
    const entries=[[borderOutput,borderSlider,panelBorderKey,'%'],[sidebarOutput,sidebarSlider,sidebarAlphaKey,'%'],[panelBgAlphaOutput,panelBgAlpha,panelBgAlphaKey,'%'],[contentAlphaOutput,contentAlpha,contentAlphaKey,'%'],[glassBlurOutput,glassBlur,blurKey,'px'],[glowOutput,glowStrength,glowKey,'%'],[borderWidthOutput,borderWidth,borderWidthKey,'px'],[fontSizeOutput,fontSize,fontSizeKey,'%'],[inputAlphaOutput,inputAlpha,'baili-input-alpha-v1','%'],[inputBlurOutput,inputBlur,'baili-input-blur-v1','%'],[menuBlurOutput,menuBlur,'baili-menu-blur-v1','%']];for(const [out,input,key,suffix] of entries){out.textContent=input.value+suffix;preferences.setItem(key,input.value);}for(const [input,key] of [[panelBgColor,panelBgKey],[borderColor,borderColorKey],[accentColor,accentKey]])preferences.setItem(key,input.value);
  }
  for(const input of [borderSlider,panelBgAlpha,contentAlpha,glassBlur,glowStrength,borderWidth,fontSize,panelBgColor,borderColor,accentColor,inputAlpha,inputBlur,menuBlur])input.oninput=()=>{applyInterfacePreferences();syncTheme();};sidebarSlider.oninput=()=>{applyInterfacePreferences();syncTheme();};fontColor.oninput=()=>{preferences.setItem(fontColorKey,fontColor.value);applyInterfacePreferences();};fontReset.onclick=()=>{preferences.removeItem(fontColorKey);applyInterfacePreferences();};
  const themeStyle=doc.createElement('style');themeStyle.id='baili-theme-surfaces';
  let composerObserver, wallpaperMaskFrame=0;
  const composerSelector='[data-baili-dsh-card],[data-composer-surface-variant],[class*="ComposerLayoutRoot"]';
  const composerResizes=new win.ResizeObserver(scheduleWallpaperMask);
  const maskSurfaces=new Set();
  function scheduleWallpaperMask(){
    if(disposed||wallpaperMaskFrame)return;
    wallpaperMaskFrame=win.requestAnimationFrame(()=>{
      wallpaperMaskFrame=0;
      maskWallpaper(win,frame,maskSurfaces,phase==='background'?Number(inputAlpha.value)/100:0);
    });
  }
  win.addEventListener('resize',scheduleWallpaperMask);
  doc.addEventListener('scroll',scheduleWallpaperMask,true);

  function isDarkAppearance(){
    return appearance.value==='dark'||(appearance.value==='auto'&&win.matchMedia('(prefers-color-scheme: dark)').matches);
  }
  function composerAppearance(){
    const alpha=Number(inputAlpha.value)/100;
    const dark=inputTone.value==='theme'&&isDarkAppearance();
    const tone=dark?'0,0,0':'255,255,255';
    const glass=Number(inputBlur.value)/100*(1-alpha);
    const px=Math.round(glass*40);
    const blur=px?`blur(${px}px) saturate(${(1.05+glass*.35).toFixed(2)})`:'none';
    const shadow=glass?`0 0 0 1px rgba(181,167,255,${(glass*.18).toFixed(3)}),0 8px ${Math.round(glass*28)}px rgba(84,65,165,${(glass*.36).toFixed(3)})`:'none';
    const ink=alpha>=.72?(dark?'#f5f5f5':'#202020'):'';
    return {fill:`rgba(${tone},${alpha})`,blur,shadow,ink};
  }
  function applyComposerSurface(){
    const {fill,blur,shadow}=composerAppearance();
    const current=new Set();
    for(const el of doc.querySelectorAll(composerSelector)){
      const nested=!!el.parentElement?.closest(composerSelector);
      if(!nested)current.add(el);
      el.style.setProperty('background-color',nested?'transparent':fill,'important');
      el.style.setProperty('background-image','none','important');
      el.style.setProperty('backdrop-filter',nested?'none':blur,'important');
      el.style.setProperty('-webkit-backdrop-filter',nested?'none':blur,'important');
      el.style.setProperty('box-shadow',nested?'none':shadow,'important');
    }
    for(const el of maskSurfaces){
      if(!current.has(el)){composerResizes.unobserve(el);maskSurfaces.delete(el);}
    }
    for(const el of current){
      if(!maskSurfaces.has(el)){maskSurfaces.add(el);composerResizes.observe(el);}
    }
    scheduleWallpaperMask();
  }
  function syncTheme(){
    if(disposed)return;
    const selectedDark=isDarkAppearance(),tone=selectedDark?'0,0,0':'255,255,255',base=selectedDark?'#030710':'#f5f7fa';
    const alpha=Number(opacitySlider.value)/100,sidebarA=Number(sidebarSlider.value)/100,sidebarGlass=Number(menuBlur.value)/100;
    const sidebarPx=Math.round(sidebarGlass*40),sidebarTint=Math.min(1,sidebarA+sidebarGlass*.08);
    const {fill,ink}=composerAppearance();
    opacityOutput.textContent=opacitySlider.value+'%';sidebarOutput.textContent=sidebarSlider.value+'%';
    preferences.setItem('baili-menu-alpha-v1',opacitySlider.value);
    const next=`html{--baili-base:${base};--baili-shell:rgba(${tone},.16);--baili-panel:rgba(${tone},${alpha});--baili-sidebar:rgba(${tone},${sidebarTint});--baili-input:${fill};--baili-readable:rgba(${tone},.85)}
      #root :is(.app-shell-left-panel,#app-shell-sidebar,#app-shell-sidebar>div,[data-app-shell-sidebar]){background-color:var(--baili-sidebar)!important;background-image:none!important}
      #root :is(.app-shell-left-panel,#app-shell-sidebar){backdrop-filter:${sidebarPx?`blur(${sidebarPx}px) saturate(1.12)`:'none'}!important;-webkit-backdrop-filter:${sidebarPx?`blur(${sidebarPx}px) saturate(1.12)`:'none'}!important}
      ${ink?`#root :is([data-baili-dsh-card],[data-composer-surface-variant],[class*="ComposerLayoutRoot"]) :is([contenteditable="true"],textarea){color:${ink}!important;caret-color:${ink}!important}`:''}
      :is([role=menu],[data-radix-menu-content],[data-radix-popover-content],[data-radix-popper-content-wrapper]>*){background-color:var(--baili-panel)!important;backdrop-filter:blur(18px) saturate(1.12)!important;-webkit-backdrop-filter:blur(18px) saturate(1.12)!important}`;
    if(themeStyle.textContent!==next)themeStyle.textContent=next;applyComposerSurface();
  }
  let themeTimer=0;const themeObserver=new win.MutationObserver(()=>{win.clearTimeout(themeTimer);themeTimer=win.setTimeout(syncTheme,40);});
  themeObserver.observe(root,{attributes:true,attributeFilter:['class','style','data-theme']});themeObserver.observe(doc.querySelector('#root'),{attributes:true,attributeFilter:['class','style','data-theme']});composerObserver=new win.MutationObserver(()=>{win.clearTimeout(themeTimer);themeTimer=win.setTimeout(applyComposerSurface,20);});composerObserver.observe(doc.querySelector('#root'),{childList:true,subtree:true});opacitySlider.oninput=syncTheme;
  function backgroundSync(){if(phase!=='background')return;if(config.nativeIntro){scene?.pause(true);scene?.show(false);return;}const hold=backgroundPaused||strength===0;
    if(wallpaperReady&&!workStarted){wallpaper.start();workStarted=true;}
    scene?.pause(wallpaperReady||hold);wallpaper?.show(wallpaperReady);wallpaper?.pause(hold);}
  function setStrength(value) {strength=Math.max(0,Math.min(1,Number(value)||0));output.textContent=Math.round(strength*100)+'%';
    if(phase==='background'){frame.style.opacity=String(strength);frame.hidden=strength===0;backgroundSync();}}
  function finish() {if(disposed)return;phase='background';if(bgItems[currentBg])useBg(currentBg);frame.style.zIndex='0';frame.style.opacity=String(strength);frame.style.pointerEvents='none';frame.hidden=false;
    skip.hidden=true;
    scheduleWallpaperMask();
    backgroundSync();if(previousFocus?.isConnected)previousFocus.focus({preventScroll:true});}
  function replay() {if(!ready||disposed)return;if(!scene)scene=mountVideo(win,frame,assets.startup,{...config,loop:false},finish);phase='playing';scheduleWallpaperMask();frame.style.display='block';customBg.pause();customBg.style.display='none';customImg.style.display='none';frame.hidden=false;frame.style.zIndex='0';frame.style.opacity='1';frame.style.pointerEvents='none';
    root.removeAttribute('data-baili-active');skip.hidden=false;workStarted=false;wallpaper?.show(false);scene.pause(false);scene.replay();}
  function dispose() {if(disposed)return;disposed=true;phase='disposed';
    composerResizes.disconnect();win.cancelAnimationFrame(wallpaperMaskFrame);
    win.removeEventListener('resize',scheduleWallpaperMask);
    doc.removeEventListener('scroll',scheduleWallpaperMask,true);
    cleanupDeletion();cleanupPanels();win.clearTimeout(retryPrefs);prefsSocket?.close();win.clearTimeout(watchdog);win.clearTimeout(themeTimer);win.clearTimeout(presentationTimer);themeObserver.disconnect();composerObserver?.disconnect();themeStyle.remove();wallpaper?.dispose();scene?.dispose();win.removeEventListener('keydown',key,true);frame.remove();controls.remove();style.remove();
    
    win.removeEventListener('keydown',key,true);win.removeEventListener('pagehide',dispose);delete win.__bailiCodexSkin;}
  // Capture the private binding supplied by the existing launcher, then remove
  // its public name. The renderer makes no request to the loopback media port.
  const bridge = config.mediaBridge;
  const sendToHelper = bridge ? win[bridge.binding] : null;
  if (typeof sendToHelper==='function') Reflect.deleteProperty(win,bridge.binding);
  function makeMediaSocket(){
    const id=Array.from(win.crypto.getRandomValues(new Uint8Array(12)),byte=>byte.toString(16).padStart(2,'0')).join('');
    const socket={readyState:0,bufferedAmount:0,send,close};
    function post(kind,body){sendToHelper(JSON.stringify({token:bridge.token,id,kind,body}));}
    function send(data){
      if(socket.readyState!==1)throw Error('Local media connection closed');
      const bytes=typeof data!=='string';
      const body=bytes?win.btoa(String.fromCharCode(...new Uint8Array(data))):data;
      socket.bufferedAmount+=body.length;
      post(bytes?'bytes':'text',body);
    }
    function close(){
      if(socket.readyState===3)return;
      socket.readyState=3;
      delete win[bridge.callback];
      post('close');
    }
    Object.defineProperty(win,bridge.callback,{configurable:true,value:(stream,type,data)=>{
      if(stream!==id||socket.readyState===3)return;
      if(type==='open'){socket.readyState=1;socket.onopen?.();}
      else if(type==='message')socket.onmessage?.({data});
      else if(type==='ack')socket.bufferedAmount=Math.max(0,socket.bufferedAmount-data);
      else if(type==='close'){socket.readyState=3;socket.onclose?.();}
    }});
    win.queueMicrotask(()=>post('open'));
    return socket;
  }
  let prefsSocket, retryPrefs, lastLibraryRequest='', introLibraryUI;
  function requestIntro(action, key) {
    if (prefsSocket?.readyState !== win.WebSocket.OPEN) return false;
    prefsSocket.send(JSON.stringify({action, key}));
    return true;
  }
  function connectPrefs(){
    if(disposed || (!sendToHelper && (!config.uiPort || !config.uiKey)))return;
    try {
      prefsSocket=sendToHelper?makeMediaSocket():new win.WebSocket('ws://127.0.0.1:'+config.uiPort);
    }catch{return;}
    prefsSocket.onopen=()=>{
      if(!sendToHelper)prefsSocket.send(config.uiKey);
      introLibraryUI?.reloadIfVisible();
    };
    prefsSocket.onmessage=e=>{try{
      const pref=JSON.parse(e.data);
      if (pref.type?.startsWith('intro')) {
        introLibraryUI?.receive(pref);
        return;
      }
      if(Number.isFinite(pref.alpha)&&pref.alpha>=0&&pref.alpha<=1){slider.value=String(Math.round(pref.alpha*100));setStrength(pref.alpha);}
      if(pref.libraryRequest && pref.libraryRequest!==lastLibraryRequest){
        lastLibraryRequest=pref.libraryRequest;
        panel.hidden=true;toggle.setAttribute('aria-expanded','false');
        mediaPanel.hidden=false;mediaToggle.setAttribute('aria-expanded','true');renderMedia();
      }
    }catch{}};
    prefsSocket.onclose=()=>{
      if(disposed)return;
      introLibraryUI?.disconnect();
      retryPrefs=win.setTimeout(connectPrefs,2000);
    };
  }
  connectPrefs();
  function showPanel() {mediaPanel.hidden=true;mediaToggle.setAttribute('aria-expanded','false');panel.hidden=!panel.hidden;toggle.setAttribute('aria-expanded',String(!panel.hidden));}
  function key(e) {if(e.ctrlKey&&e.altKey&&e.code==='KeyB'){e.preventDefault();showPanel();}
    else if(e.key==='Escape' && phase==='playing'){e.preventDefault();scene?.skip();}}
  toggle.onclick=showPanel;skip.onclick=()=>scene?.skip();slider.oninput=()=>setStrength(Number(slider.value)/100);reduce.onchange=()=>{scene?.setReduced(reduce.checked);wallpaper?.setReduced(reduce.checked);backgroundSync();};
  const replayButton = controls.querySelector('[data-action=replay]');
  replayButton.onclick = replay;
  if (config.nativeIntro) replayButton.style.display = 'none';
  controls.querySelector('[data-action=pause]').onclick=e=>{backgroundPaused=!backgroundPaused;if(phase==='background')backgroundSync();else scene?.pause(backgroundPaused);e.target.textContent=backgroundPaused?'继续背景':'暂停背景';};
  let watchdog=win.setTimeout(()=>{if(!presented){failure='No visible progressing first frame';dispose();}},25000);
  function confirmPresentation(){
    if(disposed)return;
    const s=scene?.status(),r=frame.getBoundingClientRect();
    if(ready && !doc.hidden && r.width>0 && r.height>0 && (s?.presented || (config.nativeIntro && wallpaper?.status()?.presented))){
      presented=true;win.clearTimeout(watchdog);return;
    }
    presentationTimer=win.setTimeout(confirmPresentation,100);
  }
  function initialize(){
    if(disposed)return;
    try{
      const fw=win, fd=doc;
      fw.addEventListener('keydown',key,true);
      if(config.nativeIntro){ready=true;win.clearTimeout(watchdog);finish();return;}
      scene=mountVideo(fw,frame,assets.startup,{...config,loop:false},finish);
      scene.ready.then(()=>{
        if(disposed)return;ready=true;if(phase==='loading')phase='playing';scene.show(true);scene.setReduced(reduce.checked);confirmPresentation();
        if(config.nativeIntro){scene.skip();win.clearTimeout(watchdog);win.clearTimeout(presentationTimer);return;}
        if(reduce.checked)scene.skip();
        win.setTimeout(()=>{
          if(disposed)return;wallpaper=mountWork(fw,frame,assets.entry,assets.video,config,mountVideo);
          wallpaper.ready.then(()=>{if(disposed)return;wallpaperReady=true;wallpaper.setReduced(reduce.checked);backgroundSync();}).catch(e=>{if(disposed)return;failure='Background film: '+e.message;dispose();});
        },1200);
      }).catch(()=>dispose());
    }catch{dispose();}
  }
  win.__bailiCodexSkin={dispose,replay,openSettings:showPanel,status:()=>({ready,nativeBackground:!!config.nativeIntro,rendererReady:!!win.__bailiDsh && phase==='background' && !frame.hidden && frame.style.display!=='none' && (customBg.style.display==='block' && customBg.readyState>=2 && customBg.currentTime>0 && !customBg.paused || customImg.style.display==='block' && customImg.naturalWidth>0),presented,failure,visibility:doc.visibilityState,phase,strength,backgroundPaused,scene:scene?.status(),wallpaper:wallpaper?.status()})};
  function upgradePanels(){
    const make=(tag,cls,text)=>{const el=doc.createElement(tag);el.className=cls;if(text)el.textContent=text;return el;};
    const uiStyle=make('style','');uiStyle.textContent=`
#baili-controls{overflow:visible;max-height:none;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif}
#baili-controls{--ui-bg:rgba(20,23,34,.94);--ui-card:rgba(255,255,255,.055);--ui-hover:rgba(255,255,255,.1);--ui-line:rgba(255,255,255,.1);--ui-text:#f1f2fa;--ui-muted:#a3a8bc;--ui-accent:#b5a7ff;--ui-header:rgba(24,27,40,.9)}
#baili-controls[data-ui-style=soft]{--ui-bg:rgba(249,246,253,.96);--ui-card:rgba(255,255,255,.85);--ui-hover:rgba(158,118,191,.1);--ui-line:rgba(90,65,115,.12);--ui-text:#342b44;--ui-muted:#82728e;--ui-accent:#9769b8;--ui-header:rgba(249,246,253,.92)}
#baili-controls .bui-panel{position:fixed;right:22px;bottom:66px;width:min(480px,calc(100vw - 32px));max-height:min(780px,calc(100dvh - 102px));padding:0;margin:0;overflow:auto;overscroll-behavior:contain;box-sizing:border-box;border:var(--ui-border-width,1px) solid var(--ui-line);border-radius:20px;background:var(--ui-bg);color:var(--ui-text);box-shadow:0 24px 80px rgba(0,0,0,calc(.12 + var(--ui-glow,.34)*.45)),0 0 calc(34px * var(--ui-glow,.34)) color-mix(in srgb,var(--ui-accent) 55%,transparent),inset 0 1px 0 #ffffff0c;backdrop-filter:blur(var(--ui-blur,30px)) saturate(1.25);scrollbar-width:thin;scrollbar-color:var(--ui-line) transparent;animation:bui-in .18s ease-out}
#baili-controls>#baili-toggle,#baili-controls>#baili-toggle+button{min-height:36px;padding:7px 12px;border:1px solid color-mix(in srgb,var(--ui-accent) 82%,white);border-radius:11px;background:color-mix(in srgb,var(--ui-accent) 88%,#202334);color:#fff;font-size:13px;font-weight:600;box-shadow:0 5px 18px color-mix(in srgb,var(--ui-accent) 34%,transparent)}
#baili-controls>#baili-toggle:hover,#baili-controls>#baili-toggle+button:hover{background:var(--ui-accent);border-color:#fff8}
#baili-controls #baili-media{width:min(640px,calc(100vw - 32px))}
#baili-controls .bui-panel[hidden],#baili-controls [hidden]{display:none!important}
#baili-controls .bui-header{display:flex;align-items:center;justify-content:space-between;position:sticky;top:0;z-index:4;height:56px;padding:0 18px;background:var(--ui-header);backdrop-filter:blur(24px);border-bottom:1px solid var(--ui-line)}
#baili-controls .bui-header h2{font-size:calc(18px * var(--ui-font-scale,1));font-weight:600;margin:0;letter-spacing:.2px}
#baili-controls button{transition:background .16s,transform .16s;border-color:var(--ui-line);color:var(--ui-text);background:var(--ui-card);border-radius:12px;min-height:40px}
#baili-controls button:hover{background:var(--ui-hover)}#baili-controls button:active{transform:scale(.96)}
#baili-controls>#baili-toggle,#baili-controls>#baili-toggle+button{min-height:36px;padding:0 12px;border:1.5px solid rgba(191,211,255,.95);border-radius:11px;background:linear-gradient(135deg,#6857df,#9c62db);color:#fff;font-size:12px;font-weight:700;letter-spacing:.2px;text-shadow:0 1px 2px #302264;box-shadow:0 5px 16px rgba(102,77,222,.42),inset 0 1px 0 rgba(255,255,255,.34)}
#baili-controls>#baili-toggle:hover,#baili-controls>#baili-toggle+button:hover{background:linear-gradient(135deg,#7666ef,#b26ce5);border-color:#fff;box-shadow:0 10px 32px rgba(121,88,235,.58),0 0 0 3px rgba(179,162,255,.18)}
#baili-controls[data-ui-style=soft]>#baili-toggle,#baili-controls[data-ui-style=soft]>#baili-toggle+button{border-color:#7a489d;background:linear-gradient(135deg,#9a5fb8,#d26da4);color:#fff;text-shadow:0 1px 2px #673766;box-shadow:0 8px 25px rgba(153,82,166,.38),inset 0 1px 0 rgba(255,255,255,.4)}
#baili-controls>#baili-toggle[aria-expanded=true],#baili-controls>#baili-toggle+button[aria-expanded=true]{border-color:#fff;box-shadow:0 0 0 3px rgba(186,170,255,.32),0 10px 30px rgba(102,77,222,.52)}
#baili-controls .bui-close{width:32px;height:32px;min-height:32px;padding:0;border:0;border-radius:50%;font-size:23px;line-height:1;background:var(--ui-hover)}
#baili-controls .bui-content{display:block;padding:18px}
#baili-controls .bui-caption{font-size:12px;letter-spacing:.5px;color:var(--ui-muted);margin:18px 4px 8px;font-weight:500}
#baili-controls .bui-caption:first-child{margin-top:0}
#baili-controls .bui-group{display:block;background:var(--ui-card);border-radius:14px;overflow:hidden;border:var(--ui-border-width,1px) solid var(--ui-line)}
#baili-controls .bui-row{display:flex;align-items:center;gap:12px;min-height:64px;padding:12px;box-sizing:border-box;margin:0;position:relative;flex-wrap:wrap}
#baili-controls .bui-row+.bui-row:before{content:"";position:absolute;top:0;left:50px;right:12px;height:1px;background:var(--ui-line)}
#baili-controls .bui-icon{display:grid;place-items:center;width:30px;height:30px;flex:none;border-radius:9px;background:var(--ui-hover);color:var(--ui-accent);font-size:17px}
#baili-controls .bui-copy{display:block;flex:1;min-width:110px;font-size:calc(14px * var(--ui-font-scale,1));line-height:1.45}
#baili-controls .bui-copy small{display:block;color:var(--ui-muted);font-size:calc(11px * var(--ui-font-scale,1));margin-top:3px}
#baili-controls .bui-row input[type=range]{width:116px;flex:0 1 116px}
#baili-controls output{font-size:11px;white-space:nowrap;color:var(--ui-accent);background:var(--ui-hover);padding:4px 7px;border-radius:8px;min-width:29px;text-align:center}
#baili-controls input[type=range]{appearance:none;height:5px;border:0;border-radius:8px;background:var(--ui-hover);accent-color:var(--ui-accent);min-width:40px}
#baili-controls input[type=range]::-webkit-slider-thumb{appearance:none;width:16px;height:16px;border-radius:50%;background:var(--ui-accent);box-shadow:0 2px 5px #0003}
#baili-controls input[type=checkbox]{appearance:none;position:relative;width:43px;height:26px;border-radius:20px;background:var(--ui-hover);cursor:pointer;transition:.18s;flex:none}
#baili-controls input[type=checkbox]:before{content:"";position:absolute;width:20px;height:20px;left:3px;top:3px;border-radius:50%;background:white;box-shadow:0 1px 4px #0003;transition:.18s}
#baili-controls input[type=checkbox]:checked{background:var(--ui-accent)}#baili-controls input[type=checkbox]:checked:before{transform:translateX(17px)}
#baili-controls input[type=color]{width:38px;height:30px;padding:2px;border:1px solid var(--ui-line);border-radius:9px;background:var(--ui-card);cursor:pointer}#baili-controls input[type=color]::-webkit-color-swatch-wrapper{padding:1px}#baili-controls input[type=color]::-webkit-color-swatch{border:0;border-radius:6px}#baili-controls .bui-color-reset{min-height:32px;padding:5px 9px;font-size:11px}
#baili-controls .bui-segments{display:flex;gap:3px;padding:4px;background:var(--ui-card);border-radius:12px;flex-wrap:wrap}
#baili-controls .bui-segments button{flex:1;border:0;min-height:34px;padding:6px 10px;white-space:nowrap;font-size:12px}
#baili-controls .bui-segments button[aria-pressed=true]{background:var(--ui-accent);color:#fff;box-shadow:0 2px 8px #0002}
#baili-controls .bui-appearance{border:1px solid var(--ui-line);background:color-mix(in srgb,var(--ui-card) 68%,#000 10%);padding:5px}
#baili-controls .bui-appearance button{border:1px solid transparent;color:var(--ui-muted);font-weight:600}
#baili-controls .bui-appearance button[aria-pressed=true]{background:var(--ui-accent);color:#fff;border-color:color-mix(in srgb,var(--ui-accent) 45%,white);box-shadow:0 0 0 2px color-mix(in srgb,var(--ui-accent) 24%,transparent),0 4px 12px #0003}
#baili-controls[data-ui-style=soft] .bui-appearance button:not([aria-pressed=true]){background:#fff;color:#44364f;border-color:#755a842b}
#baili-controls .bui-actions{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:12px}
#baili-controls .bui-note{font-size:11px;line-height:1.6;color:var(--ui-muted);margin:12px 4px}
#baili-controls .media-toolbar{display:flex;gap:8px;margin:14px 0}
#baili-controls .media-toolbar input{background:var(--ui-card);border:1px solid var(--ui-line);border-radius:12px;color:var(--ui-text);padding:10px 12px;min-width:0;flex:1;font:inherit;height:40px;box-sizing:border-box}
#baili-controls select{appearance:none;background:var(--ui-card);color:var(--ui-text);border:1px solid var(--ui-line);padding:8px 12px;border-radius:10px;font:inherit}
#baili-controls #baili-media .media-list{max-height:none;overflow:visible;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin:14px 0}
#baili-controls #baili-media .media-item{position:relative;padding:0;border:var(--ui-border-width,1px) solid var(--ui-line);border-radius:14px;overflow:hidden;background:var(--ui-card);transition:.18s;cursor:pointer;min-width:0;outline:none}
#baili-controls #baili-media .media-item.active{border-color:var(--ui-accent);box-shadow:0 0 0 2px var(--ui-accent)}
#baili-controls #baili-media .media-item.active:after{content:"✓ 使用中";position:absolute;right:6px;top:6px;font-size:10px;padding:4px 6px;border-radius:8px;background:var(--ui-accent);color:white}
#baili-controls #baili-media .media-item img,#baili-controls #baili-media .media-video{width:100%;height:auto;aspect-ratio:16/10;object-fit:cover;border-radius:0;display:block;transition:transform .22s}
#baili-controls #baili-media .media-video{display:grid;place-items:center;background:linear-gradient(135deg,#282638,#514568);font-size:14px}
#baili-controls #baili-media .media-item:hover img{transform:scale(1.04)}
#baili-controls #baili-media .media-item strong{margin:10px 10px 3px;font-size:12px;white-space:normal;overflow-wrap:anywhere;line-height:1.5}
#baili-controls #baili-media .media-item small{margin:0 10px 10px;font-size:10px;color:var(--ui-muted)}
#baili-controls .bui-card-action{margin:0 8px 8px;width:calc(100% - 16px);min-height:32px;font-size:11px;opacity:.7}#baili-controls .media-item:hover .bui-card-action{opacity:1}
#baili-controls #baili-media .music-player{padding:16px;border:1px solid var(--ui-line);border-radius:16px;background:var(--ui-card);margin:16px 0}
#baili-controls #baili-media .music-title{white-space:normal;overflow-wrap:anywhere;color:var(--ui-text)}
#baili-controls #baili-media .music-controls{flex-wrap:wrap;gap:8px}#baili-controls .music-volume{display:flex;align-items:center;gap:7px;flex:1;min-width:160px}
#baili-controls #baili-media .music-controls #baili-music-play{background:var(--ui-accent);color:#fff}
#baili-controls #baili-media .media-row{flex-wrap:wrap;gap:8px;min-height:44px}#baili-controls #baili-media small{color:var(--ui-muted)}
#baili-controls #baili-music-list{grid-template-columns:1fr!important}#baili-controls #baili-music-list .media-item{padding:4px 6px}
#baili-controls .bui-backdrop{position:fixed;inset:0;background:#0505103d;backdrop-filter:blur(3px);z-index:-1}
@keyframes bui-in{from{opacity:0;transform:translateY(8px) scale(.98)}to{opacity:1;transform:none}}
@media(max-width:520px){#baili-controls .bui-panel{right:16px;bottom:70px}#baili-controls #baili-media .media-list{grid-template-columns:repeat(2,minmax(0,1fr))}#baili-controls .bui-row input[type=range]{flex-basis:90px;width:90px}}
@media(prefers-reduced-motion:reduce){#baili-controls *{animation:none!important;transition:none!important}}
`;style.append(uiStyle.textContent);
    const backdrop=make('div','bui-backdrop');backdrop.hidden=true;controls.prepend(backdrop);
    function closePanels(){panel.hidden=true;mediaPanel.hidden=true;toggle.setAttribute('aria-expanded','false');mediaToggle.setAttribute('aria-expanded','false');backdrop.hidden=true;}
    backdrop.onclick=closePanels;
    const bodies=new Map();
    for(const [p,title] of [[panel,'白璃设置'],[mediaPanel,'素材库']]){
      p.classList.add('bui-panel');p.setAttribute('role','dialog');p.setAttribute('aria-label',title);
      const body=make('div','bui-content');while(p.firstChild)body.append(p.firstChild);
      const header=make('header','bui-header'),h=make('h2','',title),close=make('button','bui-close','×');close.type='button';close.title='关闭（Esc）';close.setAttribute('aria-label','关闭'+title);close.onclick=closePanels;header.append(h,close);p.append(header,body);bodies.set(p,body);
    }
    const themes=[];const themeKey='baili-panel-style-v1';let selectedStyle=preferences.getItem(themeKey)==='soft'?'soft':'glass';
    function applyStyle(value){selectedStyle=value;controls.dataset.uiStyle=value;preferences.setItem(themeKey,value);for(const b of themes)b.setAttribute('aria-pressed',String(b.dataset.style===value));applyInterfacePreferences();}
    function themePicker(){const bar=make('div','bui-segments');bar.setAttribute('aria-label','界面风格');for(const [id,name] of [['glass','暗夜玻璃'],['soft','暖白雾紫']]){const b=make('button','',name);b.type='button';b.dataset.style=id;b.onclick=()=>applyStyle(id);themes.push(b);bar.append(b);}return bar;}
    const body=bodies.get(panel),note=panel.querySelector('p'),actions=panel.querySelector('[data-action=replay]').parentElement;
    const rows=[...body.querySelectorAll(':scope > label')];const cycle=rows.find(r=>!r.querySelector('input,select'));if(cycle)cycle.className='bui-note';
    const group=(title)=>{body.append(make('div','bui-caption',title));const g=make('div','bui-group');body.append(g);return g;};
    body.prepend(themePicker());const appearanceGroup=group('外观与壁纸'),generalGroup=group('播放与常规');
    const metadata={'背景强度':['◐','背景强度','调整工作壁纸的可见程度'],'右侧浏览器透明度':['▣','浏览器透明度','让背景透过右侧浏览器'],'明暗模式':['☼','明暗模式','调整壁纸画面的明暗'],'菜单透明度':['▤','菜单透明度','调整弹出菜单的背景透明度'],'输入框不透明度':['▱','输入框不透明度','从透出壁纸过渡到纯白'],'输入框底色':['◉','输入框底色','默认白色，也可跟随明暗'],'输入框玻璃强度':['◇','输入框玻璃','0% 关闭玻璃，100% 强玻璃'],'左侧菜单玻璃':['▦','左侧菜单玻璃','控制“新聊天”区域，0% 完全关闭'],'窗口背景颜色':['◉','窗口背景颜色','设置两个窗口的背景色'],'窗口背景透明度':['◌','窗口背景透明度','调整面板本身透明程度'],'内容透明度':['▧','内容透明度','调整分组卡片与控件透明度'],'玻璃模糊':['◇','玻璃模糊','控制磨砂玻璃强度'],'边框颜色':['□','边框颜色','设置窗口、卡片和素材边框'],'窗口边框透明度':['◇','边框透明度','调整设置与素材库描边透明度'],'边框大小':['▣','边框大小','调整边框粗细'],'界面字体颜色':['A','界面字体','自定义两个窗口的文字颜色'],'文字大小':['T','文字大小','调整标题和设置文字尺寸'],'流光颜色':['✦','流光颜色','设置强调色和流光颜色'],'流光强度':['✧','流光强度','调整窗口外发光强弱'],'左侧菜单透明度':['◫','左侧菜单','调整“新聊天”一侧的底色透明度'],'减少动态效果':['≈','减少动态效果','降低持续动画与运动'],'启用启动音乐':['♫','启动音乐','下次重播时生效']};
    for(const row of rows){const input=row.querySelector('input,select');if(!input)continue;const key=input.getAttribute('aria-label'),meta=metadata[key]||['◉',key,''];const copy=make('span','bui-copy',meta[1]);copy.append(make('small','',meta[2]));for(const n of [...row.childNodes])if(n.nodeType===3)n.remove();row.prepend(make('span','bui-icon',meta[0]),copy);row.className='bui-row';(input.type==='checkbox'?generalGroup:appearanceGroup).append(row);}
    actions.className='bui-actions';body.append(actions);if(cycle)body.append(cycle);if(note){note.className='bui-note';body.append(note);}
    const appearanceRow=appearance.parentElement;appearance.hidden=true;const segments=make('div','bui-segments bui-appearance');for(const option of appearance.options){const b=make('button','',option.textContent);b.type='button';const sync=()=>{for(const x of segments.children)x.setAttribute('aria-pressed',String(x.dataset.value===appearance.value));};b.dataset.value=option.value;b.onclick=()=>{appearance.value=option.value;appearance.dispatchEvent(new win.Event('change',{bubbles:true}));sync();};segments.append(b);}appearanceRow.append(segments);const syncSegments=()=>{for(const b of segments.children)b.setAttribute('aria-pressed',String(b.dataset.value===appearance.value));};appearance.addEventListener('change',syncSegments);syncSegments();
    const mediaBody=bodies.get(mediaPanel);
    mediaBody.querySelector('h3')?.remove();
    const workspaceMedia=make('div','bui-workspace-media');
    while(mediaBody.firstChild) workspaceMedia.append(mediaBody.firstChild);
    const tabs=make('div','bui-segments');
    tabs.setAttribute('aria-label','素材类别');
    let category='all';
    const introSection=make('section','bui-intro-library');
    introSection.setAttribute('aria-label','下次开场动画');
    introSection.hidden=true;
    const introControls=make('div','media-toolbar');
    const addIntro=make('button','','导入开场视频…');
    addIntro.type='button';
    const introFile=make('input','');
    introFile.type='file';
    introFile.accept='.mp4,.mov,.m4v,video/mp4,video/quicktime';
    introFile.hidden=true;
    addIntro.onclick=()=>introFile.click();
    introFile.onchange=()=>{
      const file=introFile.files[0];
      introFile.value='';
      if(file)startIntroUpload(file);
    };
    introSection.addEventListener('dragover',event=>{
      if(!event.dataTransfer?.types.includes('Files'))return;
      event.preventDefault();
      event.dataTransfer.dropEffect='copy';
    });
    introSection.addEventListener('drop',event=>{
      if(!event.dataTransfer?.files.length)return;
      event.preventDefault();
      event.stopPropagation();
      if(event.dataTransfer.files.length!==1){
        introStatus.textContent='请每次拖入一个视频。';
        return;
      }
      startIntroUpload(event.dataTransfer.files[0]);
    });
    const retry=make('button','','刷新');
    retry.type='button';
    retry.onclick=()=>reloadIntros();
    introControls.append(addIntro,retry);
    const introStatus=make('div','bui-note');
    introStatus.setAttribute('role','status');
    const introCards=make('div','media-list');
    introSection.append(introFile,introControls,introStatus,introCards);

    let introItems=[], selectedIntro='', importingIntro=false, pendingUpload=null;
    const introCovers=new Map();
    const visibleCovers=new Map();
    function startIntroUpload(file){
      if(pendingUpload)return;
      if(!/\.(mp4|mov|m4v)$/i.test(file.name)||file.size<=0||file.size>512*1024*1024){
        introStatus.textContent='请选择不超过 512 MB 的 MP4、MOV 或 M4V 视频。';
        return;
      }
      const socket=prefsSocket;
      if(socket?.readyState!==win.WebSocket.OPEN){
        introStatus.textContent='后台尚未连接，请等素材列表出现后再导入。';
        return;
      }
      pendingUpload={file,socket};
      addIntro.disabled=true;
      introStatus.textContent='正在准备导入…';
      socket.send(JSON.stringify({action:'beginIntroUpload',name:file.name,size:file.size}));
    }
    async function sendIntroVideo(){
      const upload=pendingUpload;
      if(!upload)return;
      const {file,socket}=upload;
      try{
        const chunkSize=60*1024;
        for(let offset=0;offset<file.size;offset+=chunkSize){
          while(socket.bufferedAmount>512*1024&&socket.readyState===win.WebSocket.OPEN&&pendingUpload===upload){
            await new Promise(resolve=>win.setTimeout(resolve,20));
          }
          if(socket.readyState!==win.WebSocket.OPEN||pendingUpload!==upload)return;
          const end=Math.min(offset+chunkSize,file.size);
          const chunk=await file.slice(offset,end).arrayBuffer();
          if(socket.readyState!==win.WebSocket.OPEN||pendingUpload!==upload)return;
          socket.send(chunk);
          introStatus.textContent='正在导入视频 '+Math.floor(end/file.size*100)+'%';
        }
        socket.send(JSON.stringify({action:'finishIntroUpload'}));
      }catch{
        if(socket.readyState===win.WebSocket.OPEN)socket.send(JSON.stringify({action:'cancelIntroUpload'}));
        pendingUpload=null;
        addIntro.disabled=false;
        introStatus.textContent='无法读取所选视频，请重新导入。';
      }
    }
    function sendIntro(action,key){
      if(requestIntro(action,key))return true;
      introStatus.textContent='开场动画需要后台插件。请确认菜单栏的 Codex Background已运行。';
      return false;
    }
    function reloadIntros(){
      if(!importingIntro&&!pendingUpload)introStatus.textContent=introItems.length?'':'正在读取开场动画…';
      sendIntro('listIntros');
    }
    function renderIntros(){
      visibleCovers.clear();
      introCards.replaceChildren();
      for(const item of introItems){
        const active=item.key===selectedIntro;
        const card=make('button','media-item bui-intro-card'+(active?' active':''));
        card.type='button';
        card.dataset.intro=item.key;
        card.setAttribute('aria-pressed',String(active));
        const cover=make('span','bui-intro-cover');
        cover.setAttribute('aria-hidden','true');
        cover.textContent='▣';
        visibleCovers.set(item.key, cover);
        const copy=make('span','bui-intro-copy');
        copy.append(make('strong','',item.name),make('small','', (item.builtin?'内置':'已导入')+(active?' · 下次开场':'')));
        card.append(cover,copy);
        card.onclick=()=>sendIntro('selectIntro',item.key);
        introCards.append(card);
        if(introCovers.has(item.key))showIntroCover(item.key);
      }
    }
    function showIntroCover(key){
      const cover=visibleCovers.get(key);
      if(!cover)return;
      const image=make('img','');
      image.alt='';
      image.src='data:image/jpeg;base64,'+introCovers.get(key);
      cover.replaceChildren(image);
    }
    introLibraryUI={
      items:()=>introItems,
      remove:key=>sendIntro('trashIntro',key),
      reloadIfVisible:()=>{if(!mediaPanel.hidden&&category==='intro')reloadIntros();},
      disconnect(){
        importingIntro=false;
        pendingUpload=null;
        addIntro.disabled=false;
        addIntro.textContent='导入开场视频…';
        if(!mediaPanel.hidden&&category==='intro')introStatus.textContent='后台连接已断开，正在重连…';
      },
      receive(message){
        if(message.type==='introLibrary'){
          introItems=message.items;
          selectedIntro=message.selected;
          const keys=new Set(introItems.map(item=>item.key));
          for(const key of introCovers.keys())if(!keys.has(key))introCovers.delete(key);
          if(!importingIntro&&!pendingUpload)introStatus.textContent='';
          renderIntros();
        }else if(message.type==='introCover'){
          introCovers.set(message.key,message.jpeg);
          showIntroCover(message.key);
        }else if(message.type==='introUploadReady'){
          void sendIntroVideo();
        }else if(message.type==='introUploadResult'){
          pendingUpload=null;
          addIntro.disabled=false;
          introStatus.textContent=message.message;
        }else if(message.type==='introImportOpened'){
          importingIntro=true;
          addIntro.textContent='显示文件选择窗口';
          introStatus.textContent='在文件选择窗口中选取开场视频。';
        }else if(message.type==='introImportFinished'){
          importingIntro=false;
          addIntro.textContent='导入开场视频…';
          introStatus.textContent=message.message;
        }else if(message.type==='introError'){
          pendingUpload=null;
          addIntro.disabled=false;
          introStatus.textContent=message.message;
        }
      },
    };
    for(const [value,title] of [['all','全部'],['video','视频'],['image','图片'],['music','音乐'],['intro','下次开场动画']]){
      const button=make('button','',title);
      button.type='button';
      button.dataset.category=value;
      button.setAttribute('aria-pressed',String(value==='all'));
      button.onclick=()=>{
        category=value;
        for(const item of tabs.children)item.setAttribute('aria-pressed',String(item===button));
        workspaceMedia.hidden=value==='intro';
        introSection.hidden=value!=='intro';
        if(value==='intro')reloadIntros();
        else decorateMedia();
      };
      tabs.append(button);
    }
    mediaBody.append(themePicker(),tabs,workspaceMedia,introSection);
    style.append(`
      #baili-media .bui-workspace-media[hidden],#baili-media .bui-intro-library[hidden]{display:none}
      #baili-media .bui-intro-library .media-toolbar{display:flex;gap:8px;margin:10px 0}
      #baili-controls #baili-media .bui-intro-card{display:flex;align-items:center;text-align:left;width:100%;gap:10px;padding:8px}
      #baili-controls #baili-media .bui-intro-card.active:after{content:none}
      #baili-media .bui-intro-cover{display:grid;place-items:center;flex:none;width:96px;height:54px;border-radius:6px;overflow:hidden;background:#171421;color:#b5a7ce}
      #baili-controls #baili-media .bui-intro-cover img{width:100%;height:100%;object-fit:cover}
      #baili-media .bui-intro-copy{display:grid;gap:4px;min-width:0}
      #baili-controls #baili-media .bui-intro-copy strong,#baili-controls #baili-media .bui-intro-copy small{margin:0}
      #baili-media .bui-intro-copy strong{overflow:hidden;text-overflow:ellipsis}
    `);
    function decorateMedia(){for(const card of bgList.children){const item=bgItems[Number(card.dataset.bg)]||{name:card.querySelector('strong')?.textContent||'素材',kind:card.querySelector('small')?.textContent.startsWith('图片')?'image':'video'};card.hidden=category==='music'||(category==='image'&&item.kind!=='image')||(category==='video'&&item.kind==='image');card.tabIndex=0;card.setAttribute('role','button');card.setAttribute('aria-label','应用 '+item.name);card.setAttribute('aria-pressed',String(card.classList.contains('active')));card.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();card.click();}};if(!card.querySelector('.bui-card-action')){const b=make('button','bui-card-action','应用背景');b.type='button';card.append(b);}}musicList.hidden=category!=='all'&&category!=='music';}
    const cardsObserver=new win.MutationObserver(decorateMedia);cardsObserver.observe(bgList,{childList:true});decorateMedia();
    for(const item of bgItems.filter(x=>x.builtin&&!x.thumb))void ensureSilent(item).then(()=>makeThumb(item)).then(()=>{if(!disposed)renderMedia();}).catch(()=>{});
    const visibilityObserver=new win.MutationObserver(records=>{
      backdrop.hidden=panel.hidden&&mediaPanel.hidden;
      if(records.some(record=>record.target===mediaPanel))introLibraryUI.reloadIfVisible();
      syncSegments();
    });visibilityObserver.observe(panel,{attributes:true,attributeFilter:['hidden']});visibilityObserver.observe(mediaPanel,{attributes:true,attributeFilter:['hidden']});
    const oldShow=toggle.onclick;toggle.onclick=()=>{mediaPanel.hidden=true;mediaToggle.setAttribute('aria-expanded','false');oldShow();};
    const escape=e=>{if(e.key==='Escape'&&(!panel.hidden||!mediaPanel.hidden)){e.preventDefault();e.stopImmediatePropagation();closePanels();}};win.addEventListener('keydown',escape,true);
    applyStyle(selectedStyle);
    return ()=>{cardsObserver.disconnect();visibilityObserver.disconnect();win.removeEventListener('keydown',escape,true);};
  }
  const cleanupPanels=upgradePanels();
  const cleanupDeletion=installDeletion();
  function installDeletion(){
    const css=doc.createElement('style');css.textContent=`#baili-controls .baili-context{position:fixed;z-index:8;width:190px;padding:6px;border-radius:13px;border:1px solid var(--ui-line);background:var(--ui-bg);backdrop-filter:blur(24px);box-shadow:0 12px 36px #0005}#baili-controls .baili-context button{width:100%;min-height:42px;text-align:left;border:0;color:#eb687e;background:transparent}#baili-controls .baili-context button:disabled{color:var(--ui-muted);cursor:default}#baili-controls .baili-delete-note{position:fixed;bottom:78px;left:50%;transform:translateX(-50%);z-index:9;background:var(--ui-bg);border:1px solid var(--ui-line);color:var(--ui-text);padding:12px 18px;border-radius:12px;box-shadow:0 8px 30px #0004;max-width:calc(100vw - 60px);line-height:1.5}`;style.append(css.textContent);
    let menu,note,noteTimer;const pending=new Set();
    const dismiss=()=>{menu?.remove();menu=null;};
    function notify(message){note?.remove();win.clearTimeout(noteTimer);note=doc.createElement('div');note.className='baili-delete-note';note.setAttribute('role','status');note.textContent=message;controls.append(note);noteTimer=win.setTimeout(()=>{note?.remove();note=null;},4500);}
    async function removeItem(kind,id){
      const items=kind==='music'?musicItems:bgItems;
      const item=items.find(x=>x.id===id);if(!item||item.builtin||pending.has(id))return;
      pending.add(id);
      try{
        await mediaDB.remove(id);if(disposed)return;
        const index=items.findIndex(x=>x.id===id);if(index<0)return;
        const current=kind==='music'?currentMusic:currentBg;
        items.splice(index,1);
        if(kind==='music'){
          if(index===current){audio.pause();audio.removeAttribute('src');audio.load();musicPlay.textContent='▶';musicProgress.value='0';musicProgress.style.setProperty('--progress','0%');musicCurrent.textContent='0:00';musicTotal.textContent='0:00';if(items.length)loadMusic(Math.min(index,items.length-1),false);else{currentMusic=0;musicTitle.textContent='未选择音乐';musicSubtitle.textContent='本地音乐';}}
          else if(index<current)currentMusic--;
        }else if(index===current){await selectBackground(0);}else if(index<current)currentBg--;
        for(const url of [item.url,item.silentUrl])if(url?.startsWith('blob:'))win.URL.revokeObjectURL(url);
        renderMedia();notify('已从素材库删除「'+item.name+'」，原始文件保留');
      }catch(error){notify('删除失败，请重试：'+(error?.message||'数据库不可用'));}
      finally{pending.delete(id);}
    }
    function context(event){
      const card=event.target.closest('[data-bg],[data-music],[data-intro]');if(!card)return;
      event.preventDefault();event.stopPropagation();dismiss();
      const kind=card.hasAttribute('data-intro')?'intro':card.hasAttribute('data-music')?'music':'background';
      const item=kind==='intro'
        ? introLibraryUI?.items().find(intro=>intro.key===card.dataset.intro)
        : (kind==='music'?musicItems:bgItems)[Number(kind==='music'?card.dataset.music:card.dataset.bg)];
      if(!item)return;
      menu=doc.createElement('div');menu.className='baili-context';menu.setAttribute('role','menu');
      const button=doc.createElement('button');button.type='button';button.setAttribute('role','menuitem');button.textContent=item.builtin?'内置素材不可删除':kind==='intro'?'移到废纸篓':'删除素材';button.disabled=!!item.builtin;
      button.onclick=()=>{dismiss();if(kind==='intro')introLibraryUI.remove(item.key);else void removeItem(kind,item.id);};menu.append(button);controls.append(menu);
      menu.style.left=Math.max(8,Math.min(event.clientX,win.innerWidth-menu.offsetWidth-8))+'px';menu.style.top=Math.max(8,Math.min(event.clientY,win.innerHeight-menu.offsetHeight-8))+'px';button.focus();
    }
    const outside=e=>{if(menu&&!menu.contains(e.target))dismiss();};
    const escape=e=>{if(e.key==='Escape'&&menu){dismiss();e.preventDefault();e.stopImmediatePropagation();}};
    mediaPanel.addEventListener('contextmenu',context);doc.addEventListener('pointerdown',outside,true);doc.addEventListener('scroll',dismiss,true);win.addEventListener('keydown',escape,true);
    return ()=>{dismiss();note?.remove();win.clearTimeout(noteTimer);mediaPanel.removeEventListener('contextmenu',context);doc.removeEventListener('pointerdown',outside,true);doc.removeEventListener('scroll',dismiss,true);win.removeEventListener('keydown',escape,true);};
  }
  doc.head.append(style,themeStyle);doc.body.appendChild(controls);syncTheme();doc.body.appendChild(frame);initialize();
  win.addEventListener('keydown',key,true);win.addEventListener('pagehide',dispose,{once:true});
  return {installed:true};
}

export async function buildPayload(root, mediaBridge = null) {
  const [startup,video,entry,configText]=await Promise.all(['startup.mp4','wallpaper.mp4','handoff.mp4','config.json'].map(x=>readFile(join(root,x))));
  const config=JSON.parse(configText);
  if(config.wallpaperFile!=='wallpaper.mp4')throw new Error('Expected the dedicated local wallpaper.mp4');
  if(startup.length+video.length+entry.length>23*1024*1024)throw new Error('Combined films exceed the 23 MiB local payload limit');
  const [extra,sword]=await Promise.all([
    readFile(join(root,'../wynneceles/loop.mp4')),
    readFile(join(root,'../wynneceles/loop_sword.mp4')),
  ]);
  config.nativeIntro=process.env.BAILI_NATIVE_INTRO==='1';
  if(mediaBridge)config.mediaBridge=mediaBridge;
  if(config.nativeIntro){if(!mediaBridge){config.uiKey=process.env.BAILI_UI_KEY;config.uiPort=Number(process.env.BAILI_UI_PORT)||0;}const a=Number(process.env.BAILI_UI_ALPHA);if(Number.isFinite(a))config.backgroundStrength=Math.max(0,Math.min(1,a));}
  config.nativePreset=process.env.BAILI_NATIVE_PRESET||'wynneceles';
  const assets={wynneLoop:'data:video/mp4;base64,'+extra.toString('base64'),wynneSwordLoop:'data:video/mp4;base64,'+sword.toString('base64'),startup:'data:video/mp4;base64,'+startup.toString('base64'),video:'data:video/mp4;base64,'+video.toString('base64'),entry:'data:video/mp4;base64,'+entry.toString('base64')};
  const dsh = await buildDshPayload(root);
  const baili = `(${installSkin.toString()})(window,null,${JSON.stringify(assets)},${JSON.stringify(config)},${mountFilm.toString()},${mountWorkFilms.toString()},${setComposerWallpaperMask.toString()})`;
  return `(() => { const result=${baili}; if(result.installed) result.glow=${dsh}; return result; })()`;
}
