export function formatRecordingDuration(seconds){
  const value=Math.max(0,Math.round(seconds)||0);
  return `${Math.floor(value/60)}:${String(value%60).padStart(2,"0")}`;
}

// One session owns permission requests, tracks, recorder and its automatic stop.
export function createRecordingSession(getUserMedia){
  let generation=0,active=false,disposed=false,stream=null,recorder=null,limit=null;
  return {
    async acquire(constraints){
      if(active||disposed)return null;
      active=true;
      const token=++generation;
      try{
        const acquired=await getUserMedia(constraints);
        if(disposed||token!==generation){acquired.getTracks().forEach(track=>track.stop());return null;}
        stream=acquired;return acquired;
      }catch(error){if(token===generation)active=false;throw error;}
    },
    attach(value){recorder=value;},
    setLimit(callback,ms){clearTimeout(limit);limit=setTimeout(callback,ms);},
    finish(discard=false){
      ++generation;active=false;clearTimeout(limit);limit=null;
      const current=recorder;recorder=null;
      if(current){
        if(discard){current.onstop=null;current.ondataavailable=null;}
        if(current.state!=="inactive")current.stop();
      }
      stream?.getTracks().forEach(track=>track.stop());stream=null;
    },
    dispose(){disposed=true;this.finish(true);},
  };
}
