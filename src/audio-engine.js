export function createAudioEngine({absMediaUrl,getCachedMediaSrc,ensureMediaDownloaded,Capacitor,NativeMedia,readAudioMetadata=async()=>({})}){
return {
  el: null,
  queue: [],
  idx: -1,
  playing: false,
  error: "",
  _playGeneration:0,
  _wantPlay:false,
  shuffle: false,
  repeat: "off",   // "off" | "one" | "all"
  speed: 1,
  posCache: {},    // { [trackId]: seconds }
  historyStack: [], // История индексов для корректного prev() в shuffle-режиме
  _lastMediaPosUpdate: 0,
  listeners: new Set(),

  get track(){ return this.queue[this.idx] || null; },

  notify(){
    const snap={
      queue:[...this.queue], idx:this.idx,
      track:this.track, playing:this.playing,
      shuffle:this.shuffle, repeat:this.repeat, speed:this.speed, error:this.error,
    };
    try{this.listeners.forEach(fn=>{try{fn(snap);}catch{/* Optional platform capability; playback remains available. */}});}catch{/* Optional platform capability; playback remains available. */}
    try{this._syncNativeMedia();}catch{/* Optional platform capability; playback remains available. */}
  },

  _buildEl(src){
    if(this.el){try{this.el.pause();this.el.src="";}catch{/* Optional platform capability; playback remains available. */}}
    const a=new Audio(src);
    a.preload="metadata";
    a.preservesPitch=true;
    a.playbackRate=this.speed;
    a.onended=()=>{
      if(this.el!==a)return;
      this.posCache[a._rmgTrackId]=0;
      if(this.repeat==="one"){a.currentTime=0;a.play().catch(()=>{});return;}
      const ni=this._nextIdx();
      if(ni!==-1){this.jumpTo(ni,false,true);}else{this.playing=false;this.notify();}
    };
    this.el=a;
    return a;
  },

  _nextIdx(){
    if(!this.queue.length)return -1;
    if(this.shuffle){
      const cands=this.queue.map((_,i)=>i).filter(i=>i!==this.idx);
      if(!cands.length)return this.repeat==="all"?this.idx:-1;
      return cands[Math.floor(Math.random()*cands.length)];
    }
    if(this.idx<this.queue.length-1)return this.idx+1;
    return this.repeat==="all"?0:-1;
  },

  _prevIdx(){
    if(!this.queue.length)return -1;
    if(this.shuffle){
      // В shuffle-режиме возвращаемся к предыдущему прослушанному треку из historyStack
      if(this.historyStack.length>0){
        return this.historyStack[this.historyStack.length-1];
      }
      return -1;
    }
    if(this.idx>0)return this.idx-1;
    return this.repeat==="all"?this.queue.length-1:-1;
  },

  _savePos(){
    // БАГ-ФИКС «позиция утекает на другой трек»: между сменой this.idx (сразу)
    // и созданием нового <audio> (асинхронно, после резолва кэша) this.track
    // указывал на НОВЫЙ трек, а this.el — на СТАРЫЙ: _savePos в этом окне
    // записывал позицию старой песни (30с) под id новой — новая песня
    // стартовала с 30с. Лечение: элемент хранит id СВОЕГО трека, позиция
    // сохраняется ТОЛЬКО под него — спаривание невозможно разъехать.
    const tid=this.el?._rmgTrackId;
    if(tid)this.posCache[tid]=this.el.currentTime;
    try{localStorage.setItem("rmg_audio_positions_v2",JSON.stringify(this.posCache));}catch{/* Optional platform capability; playback remains available. */}
  },

  jumpTo(i,fromPrev=false,skipSave=false){
    if(!skipSave)this._savePos();
    // Сохраняем текущий индекс в историю (только при движении вперёд, не при prev)
    if(!fromPrev&&this.idx!==-1&&this.idx!==i){
      this.historyStack.push(this.idx);
      if(this.historyStack.length>50)this.historyStack.shift(); // Ограничиваем размер
    }
    if(!Number.isInteger(i)||i<0||i>=this.queue.length)return;
    this.el?.pause();this.playing=false;this.error="";this._wantPlay=true;
    this.idx=i;
    const t=this.track;
    if(!t){this.playing=false;this.notify();return;}
    this.notify(); // сразу показываем трек в мини-плеере, не ждём резолва src
    this._startTrack(t);
  },

  // ── Локально-первое воспроизведение ──────────────────────────────────────
  // Трек резолвится через медиа-кэш (SQLite+диск): если файл скачан — играем
  // локально МГНОВЕННО и без сети (офлайн работает). Если нет — играем по
  // сетевому URL как раньше, а В ФОНЕ докачиваем файл в кэш, чтобы следующий
  // запуск был локальным. Следующий трек очереди префетчится заранее.
  _trackSrc:new Map(), // trackId → резолвнутый src
  async _resolveTrackSrc(t){
    if(!t)return "";
    const key=JSON.stringify([t.chatId||"",t.id,t.src]);
    if(this._trackSrc.has(key))return this._trackSrc.get(key);
    let out=absMediaUrl(t.src)||"";
    try{
      if(t.chatId&&t.id&&t.src){
        const cached=await getCachedMediaSrc(t.chatId,t.id);
        if(cached){
          out=cached;
          this._trackSrc.set(key,out);
          return out;
        }
        // Фоновая докачка в кэш (НЕ ждём — играем по сети сейчас, локально в следующий раз)
        ensureMediaDownloaded(t.chatId,t.id,t.src,"audio",t.mime||"",t.bytes||0).catch(()=>{});
      }
    }catch{/* Optional platform capability; playback remains available. */}
    return out;
  },
  _prefetchNext(){
    try{
      const ni=this._nextIdx();
      if(ni===-1)return;
      const t=this.queue[ni];
      if(t?.chatId&&t?.id&&t?.src)ensureMediaDownloaded(t.chatId,t.id,t.src,"audio",t.mime||"",t.bytes||0).catch(()=>{});
    }catch{/* Optional platform capability; playback remains available. */}
  },
  async _startTrack(t,forceRemote=false){
    const generation=++this._playGeneration;
    const src=forceRemote?absMediaUrl(t.src):await this._resolveTrackSrc(t);
    if(this.track!==t||generation!==this._playGeneration)return;
    const a=this._buildEl(src);
    a._rmgTrackId=t.id;
    const current=()=>this.el===a&&this.track===t&&generation===this._playGeneration;
    const pos=this.posCache[t.id]||0;
    a.onloadedmetadata=()=>{
      if(!current())return;
      if(pos>2&&Number.isFinite(a.duration)&&pos<a.duration-1)a.currentTime=pos;
      this.notify();
    };
    a.onerror=()=>{
      if(!current())return;
      const remote=absMediaUrl(t.src)||"";
      if(!forceRemote&&src!==remote){
        this._trackSrc.delete(JSON.stringify([t.chatId||"",t.id,t.src]));
        this._startTrack(t,true);return;
      }
      this.playing=false;this.error="Не удалось открыть аудиофайл. Проверьте соединение или формат.";this.notify();
    };
    const metadataSource=src;
    readAudioMetadata(metadataSource,t.mime).then(metadata=>{
      if(!current())return;
      Object.assign(t,metadata,{name:metadata.title||t.name,author:metadata.artist||t.author});this._updateMediaSession();this.notify();
    }).catch(()=>{});
    if(this._wantPlay){
      a.play().then(()=>{
        if(!current())return;
        if(!this._wantPlay){a.pause();return;}
        this.playing=true;this._updateMediaSession();this.notify();this._prefetchNext();
      }).catch(()=>{if(current()){this.playing=false;this.notify();}});
    }
    this.notify();
  },

  playTrack(track){
    // If already in queue, jump to it
    const ex=this.queue.findIndex(t=>t.id===track.id);
    if(ex!==-1){this.jumpTo(ex);return;}
    // Сохраняем позицию СТАРОГО трека здесь, ДО того как queue изменится —
    // иначе jumpTo() ниже посчитает this.track уже по новому (вставленному)
    // треку, а this.el всё ещё содержит старую позицию, и она ошибочно
    // запишется под id нового трека — из-за этого новый трек стартовал
    // с той же секунды, на которой остановился предыдущий.
    this._savePos();
    // Insert new track at current position, shift old
    if(this.idx===-1){
      this.queue=[track];
      this.idx=0;
    }else{
      this.queue.splice(this.idx,0,track);this.historyStack=[];
    }
    this.jumpTo(this.idx,false,true); // skipSave — уже сохранили выше корректно
    this._persist();
  },

  // Заменяет всю очередь списком треков (например, все аудио из текущего чата)
  // и сразу переходит на выбранный трек по его id.
  playTrackList(tracks,trackId){
    // Аналогично playTrack: сохраняем позицию ДО подмены очереди, и просим
    // jumpTo не сохранять повторно (после подмены this.track указывал бы
    // не на тот трек).
    this._savePos();
    this.queue=[...tracks];
    this.historyStack=[]; // новая очередь — старая история переходов больше не актуальна
    const i=Math.max(0,tracks.findIndex(t=>t.id===trackId));
    this.jumpTo(i,false,true);
    this._persist();
  },

  addToQueue(track){
    if(this.queue.findIndex(t=>t.id===track.id)!==-1)return;
    this.queue.push(track);
    if(this.idx===-1){this.jumpTo(0);}
    this.notify();
    this._persist();
  },

  play(){
    if(!this.track)return;
    this._wantPlay=true;this.error="";
    if(!this.el||this.el._rmgTrackId!==this.track.id){this._startTrack(this.track);return;}
    const a=this.el;
    a.play().then(()=>{
      if(this.el!==a)return;
      if(!this._wantPlay){a.pause();return;}
      this.playing=true;this._updateMediaSession();this.notify();
    }).catch(()=>{if(this.el===a){this.playing=false;this.notify();}});
  },

  pause(){
    this._wantPlay=false;
    if(!this.el){this.playing=false;this.notify();return;}
    this.el.pause();
    this.playing=false;
    this._updateMediaSession();
    this.notify();
  },

  next(){const ni=this._nextIdx();if(ni!==-1)this.jumpTo(ni);},
  prev(){
    if(this.el&&this.el.currentTime>3){this.el.currentTime=0;return;}
    if(this.shuffle&&this.historyStack.length>0){
      const pi=this.historyStack.pop();
      this.jumpTo(pi,true);
      return;
    }
    const pi=this._prevIdx();if(pi!==-1)this.jumpTo(pi,true);
  },

  seek(ratio){if(!Number.isFinite(ratio)||!this.el||!Number.isFinite(this.el.duration))return;this.seekTo(Math.max(0,Math.min(1,ratio))*this.el.duration);},
  seekTo(sec){if(!Number.isFinite(sec)||!this.el||!Number.isFinite(this.el.duration))return;this.el.currentTime=Math.max(0,Math.min(this.el.duration,sec));this._updateMediaSessionPosition(true);this._syncNativeMedia();},

  setSpeed(s){
    if(!Number.isFinite(s)||s<0.5||s>2)return;
    this.speed=s;
    if(this.el)this.el.playbackRate=s;
    this._updateMediaSessionPosition(true);
    this._syncNativeMedia();
    this.notify();this._persist();
  },

  setRepeat(m){this.repeat=m;this.notify();this._persist();},
  setShuffle(v){this.shuffle=v;this.notify();this._persist();},

  removeFromQueue(i){
    if(!Number.isInteger(i)||i<0||i>=this.queue.length)return;
    this.historyStack=[];
    this._savePos();
    this.queue.splice(i,1);
    if(i<this.idx)this.idx--;
    else if(i===this.idx){
      if(!this.queue.length){this.stop();return;}
      if(this.idx>=this.queue.length)this.idx=this.queue.length-1;
      this.jumpTo(this.idx);
    }
    this.notify();this._persist();
  },

  reorderQueue(from,to){
    if(from===to||from<0||to<0||from>=this.queue.length||to>=this.queue.length)return;
    this.historyStack=[];
    const item=this.queue.splice(from,1)[0];
    this.queue.splice(to,0,item);
    // Adjust current index
    if(this.idx===from){this.idx=to;}
    else if(from<this.idx&&to>=this.idx){this.idx--;}
    else if(from>this.idx&&to<=this.idx){this.idx++;}
    this.notify();this._persist();
  },

  stop(){
    ++this._playGeneration;this._wantPlay=false;this.error="";
    this._savePos();
    if(this.el){try{this.el.pause();this.el.src="";}catch{/* Optional platform capability; playback remains available. */}this.el=null;}
    this.playing=false;this.idx=-1;this.queue=[];this.historyStack=[];
    try{this._syncNativeMedia();}catch{/* Optional platform capability; playback remains available. */} // трека нет → NativeMedia.clear()
    this.notify();this._persist();
  },

  _updateMediaSession(){
    if(!("mediaSession" in navigator))return;
    const t=this.track;if(!t)return;
    try{
      navigator.mediaSession.metadata=new MediaMetadata({
        title:t.name||"Audio",
        artist:t.author||t.chatName||"RedMrxGram",
        album:t.ext||"",
        artwork:t.coverUrl?[{src:t.coverUrl}]:[]
      });
      navigator.mediaSession.playbackState=this.playing?"playing":"paused";
      navigator.mediaSession.setActionHandler("play",()=>this.play());
      navigator.mediaSession.setActionHandler("pause",()=>this.pause());
      navigator.mediaSession.setActionHandler("previoustrack",()=>this.prev());
      navigator.mediaSession.setActionHandler("nexttrack",()=>this.next());
      navigator.mediaSession.setActionHandler("seekto",({seekTime})=>this.seekTo(seekTime));
      navigator.mediaSession.setActionHandler("seekbackward",()=>this.seekTo(Math.max(0,(this.el?.currentTime||0)-10)));
      navigator.mediaSession.setActionHandler("seekforward",()=>this.seekTo(Math.min(this.el?.duration||0,(this.el?.currentTime||0)+10)));
      navigator.mediaSession.setActionHandler("stop",()=>this.pause());
      this._updateMediaSessionPosition(true);
    }catch{/* Optional platform capability; playback remains available. */}
  },

  _updateMediaSessionPosition(force=false){
    if(!("mediaSession" in navigator)||!navigator.mediaSession?.setPositionState)return;
    const el=this.el;
    if(!el||!isFinite(el.duration)||el.duration<=0)return;
    const now=Date.now();
    if(!force&&now-this._lastMediaPosUpdate<900)return;
    this._lastMediaPosUpdate=now;
    try{
      navigator.mediaSession.setPositionState({
        duration:el.duration,
        playbackRate:this.speed||1,
        position:Math.max(0,Math.min(el.duration,el.currentTime||0)),
      });
      navigator.mediaSession.playbackState=this.playing?"playing":"paused";
    }catch{/* Optional platform capability; playback remains available. */}
  },

  // ── Нативный медиа-плагин (Android): плеер в шторке уведомлений ───────────
  // Нативная часть — только зеркало состояния (MediaStyle-нотификация +
  // MediaSession); звук играет <audio> в WebView. Нажатия кнопок приходят
  // событием "mediaCommand" и выполняются здесь, в AUDIO_ENGINE.
  // Синхронизируем ТОЛЬКО смены состояния (трек/play/pause/seek/speed/stop),
  // НЕ каждый кадр: на Android 13+ seekbar экстраполирует позицию сам из
  // PlaybackState (position + playbackRate), на 10–12 позиция в шторке
  // статична по ограничению ОС.
  _nativeMediaReady:false,
  _initNativeMedia(){
    if(this._nativeMediaReady)return;
    if(!Capacitor.isNativePlatform())return;
    this._nativeMediaReady=true;
    try{
      NativeMedia.addListener("mediaCommand",(e)=>{
        const cmd=e?.command||"";
        const el=this.el;
        if(cmd==="play")this.play();
        else if(cmd==="pause")this.pause();
        else if(cmd==="next")this.next();
        else if(cmd==="prev")this.prev();
        else if(cmd==="rew"&&el)this.seekTo(Math.max(0,(el.currentTime||0)-10));
        else if(cmd==="ffw"&&el)this.seekTo(Math.min(el.duration||0,(el.currentTime||0)+10));
        else if(cmd==="seek"&&el&&typeof e?.position==="number")this.seekTo(e.position);
        else if(cmd==="close")this.stop();
      });
    }catch{/* Optional platform capability; playback remains available. */}
  },
  _syncNativeMedia(){
    if(!Capacitor.isNativePlatform())return;
    const t=this.track;
    if(!t){NativeMedia.clear().catch(()=>{});return;}
    this._initNativeMedia();
    NativeMedia.update({
      title:t.name||"Audio",
      author:t.author||t.chatName||"MrX",
      playing:!!this.playing,
      duration:this.el?.duration||0,
      position:this.el?.currentTime||0,
      speed:this.speed||1,
    }).catch(()=>{});
  },

  _persist(){
    try{
      localStorage.setItem("rmg_audio_queue",JSON.stringify(this.queue));
      localStorage.setItem("rmg_audio_idx",String(this.idx));
      localStorage.setItem("rmg_audio_settings",JSON.stringify({shuffle:this.shuffle,repeat:this.repeat,speed:this.speed}));
    }catch{/* Optional platform capability; playback remains available. */}
  },

  restore(){
    try{
      const q=JSON.parse(localStorage.getItem("rmg_audio_queue")||"[]");
      const i=parseInt(localStorage.getItem("rmg_audio_idx")||"-1");
      const s=JSON.parse(localStorage.getItem("rmg_audio_settings")||"{}");
      // Ключ версионирован (_v2): старые записи писались багованной логикой
      // (позиция одного трека утекала под id другого при переключении) и
      // не заслуживают доверия. Просто игнорируем старый ключ — новый
      // пишется только корректной логикой из этой версии.
      const pos=JSON.parse(localStorage.getItem("rmg_audio_positions_v2")||"{}");
      this.queue=Array.isArray(q)?q.filter(t=>t&&typeof t.src==="string"&&!t.src.startsWith("blob:")):[];
      this.idx=i>=0&&i<this.queue.length?i:(this.queue.length?0:-1);
      this.shuffle=s.shuffle||false;this.repeat=s.repeat||"off";this.speed=Number.isFinite(s.speed)&&s.speed>=0.5&&s.speed<=2?s.speed:1;
      this.posCache=pos;
      try{localStorage.removeItem("rmg_audio_positions");}catch{/* Optional platform capability; playback remains available. */}
    }catch{/* Optional platform capability; playback remains available. */}
  },
};

}
