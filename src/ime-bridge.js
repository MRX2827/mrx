export function installImeBridge(window){
let [lastHeight,lastSystem]=window.__rmgLastIme||[0,0];
let observer=null;
let _imeR={dock:null,list:null,spacer:null,near:null,onSettle:null};
let _imePad=0,_imeNear=null,_imeDockH=0,_emojiInset=0,_emojiReserve=0,_composerInset=-1,_composerSpacer=-1;
let _emojiCanReserve=false;

function applyComposerInset(near){
  if(!_imeR.dock)return;
  const inset=Math.round(Math.max(_imePad,_emojiInset));
  if(inset!==_composerInset){
    _composerInset=inset;
    _imeR.dock.style.transform=inset?`translate3d(0,${-inset}px,0)`:"";
  }
  const reserved=_emojiCanReserve?Math.max(inset,Math.ceil(_emojiReserve)):inset;
  const height=Math.round(_imeDockH+reserved);
  const spacerChanged=height!==_composerSpacer;
  if(_imeR.spacer&&spacerChanged){
    _composerSpacer=height;
    _imeR.spacer.style.height=height+"px";
  }
  if(near&&_imeR.list&&(spacerChanged||_emojiReserve)){
    const list=_imeR.list;
    list.scrollTop=list.scrollHeight-list.clientHeight-(reserved-inset);
  }
}

window.rmgSetEmojiInset=(dock,height,reserve=0)=>{
  if(!dock||dock!==_imeR.dock)return;
  const near=_imeR.near?.();
  if(_imeR.list&&Boolean(reserve)!==Boolean(_emojiReserve)){
    const list=_imeR.list;
    // Long threads reserve the space once. A short thread uses the live inset
    // so its auto margin keeps the last message just above the composer.
    _emojiCanReserve=!!reserve&&list.scrollHeight-list.clientHeight>Math.max(0,_composerInset);
    list.style.overflowAnchor=reserve?"none":"";
  }
  _emojiInset=height;
  _emojiReserve=reserve;
  applyComposerInset(near);
};
window.__rmgImeMoving=false; // true, пока длится IME-анимация (см. onScroll)
window.__rmgImeHasDock=()=>!!_imeR.dock; // нативный слой спрашивает, кому вести IME
window.__rmgImeFrame=(h,sys)=>{
  lastHeight=Math.max(0,Number(h)||0);lastSystem=Math.max(0,Number(sys)||0);
  const pad=Math.max(0,lastHeight-lastSystem);
  window.__rmgStickerImeInset?.(pad);
  window.__rmgImeMoving=true;
  window.__rmgImeH=h||0; // высота клавиатуры в CSS-px — модалки с инпутами читают её
  if(!_imeR.dock)return;
  // «У низа?» и высоту дока захватываем ОДИН раз за анимацию.
  if(_imeNear===null){
    _imeNear=!!(_imeR.near&&_imeR.near());
    _imeDockH=_imeR.dock.offsetHeight||0;
  }
  _imePad=pad;
  applyComposerInset(_imeNear);
};
window.__rmgImeSettle=(h,sys)=>{
  lastHeight=Math.max(0,Number(h)||0);lastSystem=Math.max(0,Number(sys)||0);
  const pad=Math.max(0,lastHeight-lastSystem);
  window.__rmgStickerImeInset?.(pad);
  window.__rmgImeMoving=false;
  window.__rmgImeH=h||0;
  if(_imeR.dock){
    _imeDockH=_imeR.dock.offsetHeight||0;
    _imePad=pad;
    applyComposerInset(_imeNear);
  }
  _imeNear=null;
  if(_imeR.onSettle)_imeR.onSettle();
};
window.__rmgImeLayout=()=>{
  if(!_imeR.dock)return;
  _imeDockH=_imeR.dock.offsetHeight||0;
  applyComposerInset(_imeR.near?.());
};
window.rmgRegisterImeDock=(cfg)=>{
  if(_imeR.list&&_emojiReserve)_imeR.list.style.overflowAnchor="";
  _imeR={dock:cfg?.dock||null,list:cfg?.list||null,spacer:cfg?.spacer||null,near:cfg?.near||null,onSettle:cfg?.onSettle||null};
  observer?.disconnect();observer=null;
  _imePad=Math.max(0,lastHeight-lastSystem);_imeNear=null;_imeDockH=0;_emojiInset=0;_emojiReserve=0;_composerInset=-1;_composerSpacer=-1;
  _emojiCanReserve=false;
  window.__rmgImeMoving=false;
  if(_imeR.dock)_imeR.dock.style.transform="";
  if(_imeR.dock&&_imeR.spacer){
    _imeDockH=_imeR.dock.offsetHeight||0;
    applyComposerInset(_imeR.near?.());
    if(window.ResizeObserver){observer=new window.ResizeObserver(()=>window.__rmgImeLayout());observer.observe(_imeR.dock);}
  }
};

// Browser keyboards resize the visual viewport; native Android sends exact insets.
if(!window.Capacitor?.isNativePlatform?.()&&window.visualViewport){
  const viewport=window.visualViewport;
  const update=()=>window.__rmgImeSettle(Math.max(0,window.innerHeight-viewport.height-viewport.offsetTop),0);
  viewport.addEventListener("resize",update);viewport.addEventListener("scroll",update);update();
}
return { applyComposerInset, get emojiReserve(){return _emojiReserve;} };
}
