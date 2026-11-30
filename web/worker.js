import {loadManifest,inspectInput,buildPatch} from './engine/patch.js';
let cached=null,active=null,manifestPromise=null,generation=0;
const manifest=()=>manifestPromise??=(loadManifest().catch(error=>{manifestPromise=null;throw error;}));
self.onmessage=async event=>{
  const {type,requestId,file}=event.data??{};
  if(type==='cancel'||type==='clear'){
    generation++;active?.abort();active=null;cached=null;self.postMessage({type:'cleared',requestId});return;
  }
  if(active){self.postMessage({type:'error',requestId,code:'BUSY',message:'현재 작업이 끝난 뒤 다시 시도해 주세요.'});return;}
  const ctl=new AbortController(),currentGeneration=generation;active=ctl;
  const progress=data=>{if(generation===currentGeneration)self.postMessage({type:'progress',requestId,...data});};
  try{
    if(type==='init'){
      const m=await manifest();ctl.signal.throwIfAborted();
      self.postMessage({type:'ready',requestId,applicationVersion:m.applicationVersion,version:m.patchVersion,source:m.source,expectedSha256:m.source.sha256,expectedSize:m.source.size,state:m.state});
    }else if(type==='inspect'){
      cached=null;
      const inspected=await inspectInput(file,await manifest(),{signal:ctl.signal,onProgress:progress});
      ctl.signal.throwIfAborted();if(generation!==currentGeneration)return;
      cached=inspected;self.postMessage({type:'inspected',requestId,result:cached.result});
    }else if(type==='build'){
      if(!cached)throw Object.assign(new Error('먼저 선택한 원본 EXE를 확인해 주세요.'),{code:'RECHECK'});
      if(!file||file.name!==cached.file.name||file.size!==cached.file.size||file.lastModified!==cached.file.lastModified)throw Object.assign(new Error('선택한 EXE가 바뀌었습니다. 다시 확인해 주세요.'),{code:'RECHECK'});
      const result=await buildPatch(cached,{signal:ctl.signal,onProgress:progress});
      ctl.signal.throwIfAborted();if(generation===currentGeneration)self.postMessage({type:'complete',requestId,...result});
    }else throw new Error('지원하지 않는 작업입니다.');
  }catch(error){
    if(generation===currentGeneration){
      if(type==='inspect')cached=null;
      self.postMessage({type:'error',requestId,code:error.name==='AbortError'?'CANCELLED':error.code??'PATCH_ERROR',message:error.name==='AbortError'?'작업을 취소했습니다.':error.message??'작업 중 오류가 발생했습니다.',expectedSha256:error.expectedSha256??null,actualSha256:error.actualSha256??null,expectedSize:error.expectedSize??null,actualSize:error.actualSize??null});
    }
  }finally{if(active===ctl)active=null;}
};
