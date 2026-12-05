import { Capacitor } from "@capacitor/core";

// Serialize asynchronous native calls. An old viewer must never hide the bars
// after a newer viewer has already closed. Layout/overlay flags stay unchanged.
export function createMediaBarManager(loadStatusBar){
  const owners=new Map();
  let queue=Promise.resolve(),original=null;
  const sync=()=>{
    queue=queue.then(async()=>{
      const statusBar=await loadStatusBar();
      if(!statusBar)return;
      if(owners.size&&original===null)original=await statusBar.getInfo();
      if(!original)return;
      const top=[...owners.values()].at(-1);
      const visible=top?top.visible:original.visible;
      await statusBar[visible?"show":"hide"]();
      if(!owners.size)original=null;
    }).catch(()=>{});
    return queue;
  };
  return {
    acquire(visible=true){
      const token=Symbol();owners.set(token,{visible});sync();
      return {
        setVisible(value){if(owners.has(token)){owners.set(token,{visible:value});sync();}},
        release(){if(owners.delete(token))sync();},
      };
    },
    flush:()=>queue,
  };
}
const manager=createMediaBarManager(async()=>{
  if(!Capacitor.isNativePlatform())return null;
  return (await import("@capacitor/status-bar")).StatusBar;
});
export const acquireMediaBars=visible=>manager.acquire(visible);
