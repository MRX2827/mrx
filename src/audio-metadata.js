const cache=new Map();
const MAX_COVER_BYTES=4*1024*1024;

export async function metadataFields(metadata){
  const {common={},format={}}=metadata;
  const result={};
  for(const [key,value] of Object.entries({title:common.title,artist:common.artist,album:common.album,
    sampleRate:format.sampleRate,bitrate:format.bitrate,bitsPerSample:format.bitsPerSample,
    lossless:format.lossless,container:format.container})){
    if(value!==undefined&&value!==null)result[key]=value;
  }
  const picture=(common.picture||[]).find(p=>/front/i.test(p.type||""))||common.picture?.[0];
  // Treat embedded art as image data, never as HTML or SVG markup.
  if(picture&&picture.data.length<=MAX_COVER_BYTES&&/^image\/(jpeg|png|webp|gif)$/i.test(picture.format)){
    const blob=new Blob([picture.data],{type:picture.format});
    if(typeof document!=="undefined"&&typeof createImageBitmap==="function"){
      let bitmap;
      try{
        bitmap=await createImageBitmap(blob);
        const ratio=Math.min(1,512/Math.max(bitmap.width,bitmap.height));
        const canvas=document.createElement("canvas");
        canvas.width=Math.max(1,Math.round(bitmap.width*ratio));canvas.height=Math.max(1,Math.round(bitmap.height*ratio));
        canvas.getContext("2d").drawImage(bitmap,0,0,canvas.width,canvas.height);
        result.coverUrl=canvas.toDataURL("image/jpeg",.86);
      }finally{bitmap?.close();}
    }else{
      let binary="";for(const byte of picture.data)binary+=String.fromCharCode(byte);
      result.coverUrl=`data:${picture.format};base64,${btoa(binary)}`;
    }
  }
  return result;
}

export async function readAudioFileMetadata(file){
  const {parseBlob}=await import("music-metadata");
  return metadataFields(await parseBlob(file,{duration:false,skipPostHeaders:true}));
}

export function readAudioMetadata(src){
  if(!src)return Promise.resolve({});
  if(cache.has(src))return cache.get(src);
  const pending=(async()=>{
    if(!/^https?:/i.test(src)){
      if(!/^(blob:|data:)/.test(src))return {};
      return readAudioFileMetadata(await (await fetch(src)).blob());
    }
    const [{tokenizer:makeTokenizer},{parseFromTokenizer}]=await Promise.all([import("@tokenizer/range"),import("music-metadata")]);
    const controller=new AbortController();
    const timeout=setTimeout(()=>controller.abort(),8000);
    let tokenizer,size=0,mimeType="",requested=0;
    const client={
      async getHeadInfo(){
        const response=await fetch(src,{method:"HEAD",signal:controller.signal});
        size=Number(response.headers.get("Content-Length"));mimeType=response.headers.get("Content-Type")||"";
        if(!response.ok||!Number.isSafeInteger(size)||size<=0)throw new Error("Unknown audio size");
        // Accept-Ranges is not CORS-safelisted on older MRX servers. Verify
        // actual 206 responses below instead of requiring that header.
        return {size,mimeType,acceptPartialRequests:true};
      },
      async getResponse(method,range){
        const [start,end]=range;const length=end-start+1;
        requested+=length;
        if(length<=0||requested>4*1024*1024)throw new Error("Artwork read budget exceeded");
        const response=await fetch(src,{method,headers:{Range:`bytes=${start}-${end}`},signal:controller.signal});
        if(response.status!==206){await response.body?.cancel();throw new Error("Audio server does not support ranges");}
        return {size,mimeType,acceptPartialRequests:true,
          contentRange:{firstBytePosition:start,lastBytePosition:end,instanceLength:size},
          arrayBuffer:async()=>{
            const bytes=new Uint8Array(await response.arrayBuffer());
            if(bytes.length!==length)throw new Error("Incomplete audio range");
            return bytes;
          },
        };
      },
      abort(){controller.abort();},
    };
    try{
      tokenizer=await makeTokenizer(client,{abortSignal:controller.signal,initialChunkSize:4096,minimumChunkSize:4096});
      return await metadataFields(await parseFromTokenizer(tokenizer,{duration:false,skipPostHeaders:true}));
    }finally{clearTimeout(timeout);await tokenizer?.close();}
  })().catch(()=>{cache.delete(src);return {};});
  cache.set(src,pending);
  if(cache.size>48)cache.delete(cache.keys().next().value);
  return pending;
}
