import { useState } from "react";

export function TrackArtwork({track,playing,active=true}){
  const [failed,setFailed]=useState("");
  const cover=track.coverUrl&&failed!==track.coverUrl?track.coverUrl:"";
  let hash=0;
  for(const char of String(track.id||track.name||"MRX"))hash=(hash*31+char.charCodeAt(0))>>>0;
  const hue=hash%360;
  const title=track.name||track.title||"Аудио";
  return <div className="mrx-track-artwork" data-playing={!!playing&&active} data-cover={!!cover}
    style={{"--art-hue":hue}} role="img" aria-label={cover?`Обложка: ${title}`:`Оформление: ${title}`}>
    {cover?<img src={cover} alt="" onError={()=>setFailed(cover)} draggable={false}/>:<>
      <div className="mrx-record-halo"/>
      <div className="mrx-record"><div className="mrx-record-label"><span>MRX</span><i/></div></div>
      <span className="mrx-artwork-caption">{title}</span>
    </>}
    <div className="mrx-artwork-bars" aria-hidden="true">{Array.from({length:17},(_,i)=><i key={i}
      style={{"--bar-height":`${10+((hash>>>i)%20)}px`,animationDelay:`${-i*.137}s`}}/>)}</div>
  </div>;
}
