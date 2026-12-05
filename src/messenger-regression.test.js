import test from 'node:test';
import assert from 'node:assert/strict';
import {installImeBridge} from './ime-bridge.js';
import {createRecordingSession,formatRecordingDuration} from './recording-session.js';
import {createAudioEngine} from './audio-engine.js';
import {createMediaBarManager} from './media-bars.js';
import {messageSignature} from './message-state.js';
import {readAudioMetadata,readAudioFileMetadata,metadataFields} from './audio-metadata.js';

const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function imeFixture(initial){
 let observer;
 const win={__rmgLastIme:initial,Capacitor:{isNativePlatform:()=>true},ResizeObserver:class{constructor(cb){observer=cb;}observe(){}disconnect(){}}};
 installImeBridge(win);
 const dock={style:{},offsetHeight:58},spacer={style:{}},list={style:{},scrollTop:0,scrollHeight:1500,clientHeight:800};
 const register=()=>win.rmgRegisterImeDock({dock,spacer,list,near:()=>true});register();
 return {win,dock,spacer,list,register,resize:()=>observer()};
}
test('keyboard -> photo close -> keyboard remains above IME on every reopen',()=>{
 const {win,dock,spacer}=imeFixture();
 for(let i=0;i<4;i++){
  win.__rmgImeFrame(320,24);win.__rmgImeSettle(320,24);
  assert.equal(dock.style.transform,'translate3d(0,-296px,0)');
  assert.equal(spacer.style.height,'354px');
  win.__rmgImeSettle(0,24);assert.equal(dock.style.transform,'');
 }
});
test('dock mounted while keyboard already open inherits latest native insets',()=>{
 const {dock}=imeFixture([310,24]);assert.equal(dock.style.transform,'translate3d(0,-286px,0)');
});
test('dock remount and late resize preserve keyboard displacement',()=>{
 const f=imeFixture();f.win.__rmgImeSettle(300,20);f.register();
 f.dock.offsetHeight=110;f.resize();
 assert.equal(f.spacer.style.height,'390px');assert.equal(f.dock.style.transform,'translate3d(0,-280px,0)');
});
test('emoji to keyboard handoff uses maximum, never sum, of insets',()=>{
 const f=imeFixture();f.win.rmgSetEmojiInset(f.dock,280,280);f.win.__rmgImeSettle(320,24);
 assert.equal(f.dock.style.transform,'translate3d(0,-296px,0)');
 f.win.rmgSetEmojiInset(f.dock,0,0);f.win.__rmgImeSettle(0,24);assert.equal(f.dock.style.transform,'');
});
test('web viewport offset and resize move the same composer',()=>{
 const events={};const viewport={height:500,offsetTop:20,addEventListener:(name,cb)=>{events[name]=cb;}};
 const win={innerHeight:800,visualViewport:viewport};installImeBridge(win);
 const dock={style:{},offsetHeight:60};win.rmgRegisterImeDock({dock,spacer:{style:{}}});
 assert.equal(dock.style.transform,'translate3d(0,-280px,0)');viewport.height=800;viewport.offsetTop=0;events.resize();assert.equal(dock.style.transform,'');
});
test('read receipts, deletion and replaced media invalidate message snapshot',()=>{
 const original=[{id:'m',text:'same',readBy:['a'],fileUrl:'old'}];
 for(const patch of [{readBy:['a','b']},{deletedForAll:true},{fileUrl:'new'},{edited:true}])assert.notEqual(messageSignature(original),messageSignature([{...original[0],...patch}]));
});
test('recording duration handles minutes instead of stale zero',()=>{
 assert.equal(formatRecordingDuration(67),'1:07');assert.equal(formatRecordingDuration(130),'2:10');
});
test('duplicate permission requests cannot create overlapping recordings',async()=>{
 const pending=deferred();let calls=0;const session=createRecordingSession(()=>{calls++;return pending.promise;});
 const first=session.acquire({});assert.equal(await session.acquire({}),null);assert.equal(calls,1);
 pending.resolve({getTracks:()=>[]});await first;session.dispose();
});
test('permission granted after navigation stops tracks and never starts recording',async()=>{
 const pending=deferred();let stopped=0;const session=createRecordingSession(()=>pending.promise);
 const first=session.acquire({});session.dispose();pending.resolve({getTracks:()=>[{stop(){stopped++;}}]});
 assert.equal(await first,null);assert.equal(stopped,1);
});
test('cancel recording clears automatic stop so it cannot stop a later session',async()=>{
 let automatic=0,stopped=0;const session=createRecordingSession(async()=>({getTracks:()=>[{stop(){stopped++;}}]}));
 await session.acquire({});session.setLimit(()=>automatic++,5);session.finish(true);await new Promise(r=>setTimeout(r,15));
 assert.equal(automatic,0);assert.equal(stopped,1);
});

class FakeAudio{
 constructor(src){this.src=src;this.paused=true;this.currentTime=0;this.duration=180;this.state='inactive';}
 play(){this.paused=false;return Promise.resolve();}
 pause(){this.paused=true;}
}
globalThis.Audio=FakeAudio;
globalThis.localStorage={getItem:()=>null,setItem(){},removeItem(){}};
const engine=(options={})=>createAudioEngine({absMediaUrl:src=>src,getCachedMediaSrc:async()=>null,ensureMediaDownloaded:async()=>{},Capacitor:{isNativePlatform:()=>false},NativeMedia:{},...options});
const tracks=[{id:'a',src:'https://example.test/a.mp3',chatId:'chat'},{id:'b',src:'https://example.test/b.flac',chatId:'chat'}];
test('original audio URL and pitch are preserved without a DSP graph',async()=>{
 const e=engine();e.playTrack({...tracks[0]});await tick();
 assert.equal(e.el.src,tracks[0].src);assert.equal(e.el.playbackRate,1);assert.equal(e.el.preservesPitch,true);
});
test('restored queue starts playing without requiring an existing Audio element',async()=>{
 const e=engine();e.queue=[{...tracks[0]}];e.idx=0;e.play();await tick();assert.equal(e.playing,true);
});
test('pause during cache lookup prevents late autoplay',async()=>{
 const pending=deferred();const e=engine({getCachedMediaSrc:()=>pending.promise});
 e.playTrack({...tracks[0]});e.pause();pending.resolve(null);await tick();assert.equal(e.playing,false);assert.equal(e.el.paused,true);
});
test('stop during cache lookup cannot resurrect the player',async()=>{
 const pending=deferred();const e=engine({getCachedMediaSrc:()=>pending.promise});
 e.playTrack({...tracks[0]});e.stop();pending.resolve(null);await tick();assert.equal(e.el,null);assert.equal(e.track,null);
});
test('late playback result from previous track cannot change the next track state',async()=>{
 const oldPlay=deferred();const previous=globalThis.Audio;
 globalThis.Audio=class extends FakeAudio{play(){return this.src.includes('a.mp3')?oldPlay.promise:Promise.reject(new Error('blocked'));}};
 try{const e=engine();e.playTrackList(tracks.map(t=>({...t})),'a');await tick();e.jumpTo(1);await tick();oldPlay.resolve();await tick();assert.equal(e.playing,false);assert.equal(e.track.id,'b');}
 finally{globalThis.Audio=previous;}
});
test('missing local cache falls back to absolute original URL and keeps track identity',async()=>{
 const e=engine({getCachedMediaSrc:async()=> 'https://localhost/_capacitor_file_/missing.mp3'});
 e.playTrack({...tracks[0]});await tick();e.el.onerror();await tick();
 assert.equal(e.el.src,tracks[0].src);assert.equal(e.el._rmgTrackId,'a');
});
test('seek and speed reject invalid values and clamp out of range positions',async()=>{
 const e=engine();e.playTrack({...tracks[0]});await tick();e.seekTo(999);assert.equal(e.el.currentTime,180);
 e.seekTo(-10);assert.equal(e.el.currentTime,0);e.seek(NaN);assert.equal(e.el.currentTime,0);e.setSpeed(Infinity);assert.equal(e.speed,1);
});
test('reordering shuffle queue never points previous at a different track',()=>{
 const e=engine();e.queue=tracks.map(t=>({...t}));e.idx=1;e.historyStack=[0];e.reorderQueue(0,1);assert.equal(e.track.id,'b');assert.deepEqual(e.historyStack,[]);
});
test('ended track position resets rather than resuming at its last second',async()=>{
 const e=engine();e.playTrackList(tracks.map(t=>({...t})),'a');await tick();e.el.currentTime=180;e.el.onended();await tick();assert.equal(e.posCache.a,0);
});
test('cover and sample format are read from local file without changing bytes',async()=>{
 // Minimal WAVE PCM fixture, no network or microphone required.
 const bytes=new Uint8Array(48);const view=new DataView(bytes.buffer);
 const text=(offset,value)=>{for(let i=0;i<value.length;i++)bytes[offset+i]=value.charCodeAt(i);};
 text(0,'RIFF');view.setUint32(4,40,true);text(8,'WAVE');text(12,'fmt ');view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);view.setUint32(24,44100,true);view.setUint32(28,88200,true);view.setUint16(32,2,true);view.setUint16(34,16,true);text(36,'data');view.setUint32(40,4,true);
 const file=new Blob([bytes],{type:'audio/wav'});const before=await file.arrayBuffer();
 const result=await readAudioFileMetadata(file);assert.equal(result.sampleRate,44100);assert.equal(result.bitsPerSample,16);assert.deepEqual(await file.arrayBuffer(),before);
 const art=await metadataFields({common:{picture:[{format:'image/png',data:new Uint8Array([1,2,3])}]},format:{}});assert.equal(art.coverUrl,'data:image/png;base64,AQID');
});
test('serialized media bars restore initial visibility through rapid open/close',async()=>{
 const loading=deferred(),calls=[];const manager=createMediaBarManager(()=>loading.promise);
 const viewer=manager.acquire(false);viewer.release();loading.resolve({getInfo:async()=>({visible:true}),show:async()=>calls.push('show'),hide:async()=>calls.push('hide')});
 await manager.flush();assert.deepEqual(calls,[]);
 const next=manager.acquire(false);await manager.flush();next.release();await manager.flush();assert.deepEqual(calls,['hide','show']);
});

function taggedMp3Fixture(){
 const png=Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='),c=>c.charCodeAt(0));
 const encoder=new TextEncoder();
 const frame=(id,payload)=>{
  const result=new Uint8Array(10+payload.length);result.set(encoder.encode(id));new DataView(result.buffer).setUint32(4,payload.length);result.set(payload,10);return result;
 };
 const picture=new Uint8Array(13+png.length);picture.set([0,...encoder.encode('image/png'),0,3,0]);picture.set(png,13);
 const title=frame('TIT2',new Uint8Array([0,...encoder.encode('Embedded title')]));
 const apic=frame('APIC',picture);const size=title.length+apic.length;
 const bytes=new Uint8Array(10+size+417*3);bytes.set([73,68,51,3,0,0,(size>>>21)&127,(size>>>14)&127,(size>>>7)&127,size&127]);bytes.set(title,10);bytes.set(apic,10+title.length);
 for(let i=0;i<3;i++)bytes.set([255,251,144,0],10+size+i*417);
 return {bytes,png};
}

test('embedded ID3 cover and title are extracted from original MP3 bytes',async()=>{
 const {bytes,png}=taggedMp3Fixture();
 const blob=new Blob([bytes],{type:'audio/mpeg'});
 const metadata=await readAudioFileMetadata(blob);
 assert.equal(metadata.title,'Embedded title');assert.equal(metadata.coverUrl,`data:image/png;base64,${btoa(String.fromCharCode(...png))}`);
 assert.deepEqual(new Uint8Array(await blob.arrayBuffer()),bytes);
});


test('existing server artwork is read with byte ranges even without exposed range headers',async()=>{
 const {createServer}=await import('node:http');const {bytes}=taggedMp3Fixture();let readBytes=0;
 const server=createServer((request,response)=>{
  response.setHeader('Content-Type','audio/mpeg');
  if(request.method==='HEAD'){response.setHeader('Content-Length',bytes.length);response.end();return;}
  const match=/bytes=(\d+)-(\d+)/.exec(request.headers.range||'');
  if(!match){response.writeHead(400);response.end();return;}
  const start=Number(match[1]),end=Math.min(Number(match[2]),bytes.length-1);
  const part=bytes.slice(start,end+1);readBytes+=part.length;
  response.writeHead(206,{'Content-Length':part.length});response.end(part);
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{
  const metadata=await readAudioMetadata(`http://127.0.0.1:${server.address().port}/original.mp3`);
  assert.equal(metadata.title,'Embedded title');assert(metadata.coverUrl.startsWith('data:image/png;'));
  assert(readBytes<=bytes.length*2);
 }finally{await new Promise(resolve=>server.close(resolve));}
});
