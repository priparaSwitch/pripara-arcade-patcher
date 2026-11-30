import {Sha256} from './hash.js';
import {applyPrineoDelta} from './apply-prineo-delta.mjs';
import {APP_VERSION,PATCH_VERSION,SOURCE_EXE_SHA256,SOURCE_EXE_SIZE,TARGET_EXE_SHA256,TARGET_EXE_SIZE} from '../release.js';

export function sha256(bytes){return new Sha256().update(bytes).digest();}
function fail(code,message,details={}){throw Object.assign(new Error(message),{code,...details});}
function checkAbort(signal){signal?.throwIfAborted?.();if(signal?.aborted)throw new DOMException('작업을 취소했습니다.','AbortError');}
const hashPattern=/^[a-f0-9]{64}$/;
function sourceDetails(size,hash=null){return {expectedSha256:SOURCE_EXE_SHA256,actualSha256:hash,expectedSize:SOURCE_EXE_SIZE,actualSize:size};}

export async function loadManifest(){
  const response=await fetch(new URL('../data/patch-manifest.json',import.meta.url),{method:'GET',cache:'no-cache',credentials:'omit',redirect:'error'});
  if(!response.ok)fail('MANIFEST','패치 기준표를 불러오지 못했습니다.');
  return validateManifest(await response.json());
}
export function validateManifest(manifest){
  if(manifest?.schemaVersion!==2||manifest.inputKind!=='exe'||!manifest.source||!manifest.exe||!manifest.profiles)
    fail('MANIFEST','EXE 패치 기준표의 형식이 올바르지 않습니다.');
  if(manifest.applicationVersion!==APP_VERSION||manifest.patchVersion!==PATCH_VERSION||
     manifest.source.path!=='Prineo.exe'||manifest.source.sha256!==SOURCE_EXE_SHA256||manifest.source.size!==SOURCE_EXE_SIZE||
     manifest.exe.path!=='Prineo.exe'||manifest.exe.sha256!==TARGET_EXE_SHA256||manifest.exe.size!==TARGET_EXE_SIZE)
    fail('MANIFEST_VERSION','웹페이지와 패치 데이터의 버전이 다릅니다. 새로고침한 뒤 다시 시도해 주세요.');
  const profiles=Object.keys(manifest.profiles),profile=manifest.profiles[SOURCE_EXE_SHA256];
  if(profiles.length!==1||profiles[0]!==SOURCE_EXE_SHA256||profile?.source?.path!=='Prineo.exe'||
     profile.source.sha256!==SOURCE_EXE_SHA256||profile.source.size!==SOURCE_EXE_SIZE||
     !Array.isArray(manifest.outputPaths)||manifest.outputPaths.length!==1||manifest.outputPaths[0]!=='Prineo.exe')
    fail('MANIFEST_SOURCE','지원 원본 EXE의 기준이 올바르지 않습니다.');
  const payload=profile.payload;
  if(!payload||payload.file!=='prineo-base-to-v30.ppd.gz'||payload.compression!=='gzip'||
     !Number.isSafeInteger(payload.size)||payload.size<=0||payload.size>8*1024*1024||
     !Number.isSafeInteger(payload.uncompressedSize)||payload.uncompressedSize<88||payload.uncompressedSize>8*1024*1024||
     !hashPattern.test(payload.sha256)||!hashPattern.test(payload.uncompressedSha256))
    fail('MANIFEST_PAYLOAD','차분 데이터의 검증 기준이 올바르지 않습니다.');
  return manifest;
}
async function verifySource(bytes,signal,onProgress){
  const digest=new Sha256(),chunk=2*1024*1024;
  for(let offset=0;offset<bytes.length;offset+=chunk){
    checkAbort(signal);digest.update(bytes.subarray(offset,Math.min(offset+chunk,bytes.length)));
    onProgress({stage:'verify',message:'원본 EXE SHA-256 확인',done:Math.min(offset+chunk,bytes.length),total:bytes.length});
    if(offset+chunk<bytes.length)await new Promise(resolve=>setTimeout(resolve,0));
  }
  checkAbort(signal);return digest.digest();
}
export async function inspectInput(file,manifest,{signal,onProgress=()=>{}}={}){
  validateManifest(manifest);checkAbort(signal);
  if(!file||!Number.isSafeInteger(file.size)||file.size<0||typeof file.arrayBuffer!=='function')fail('INPUT_FILE','원본 Prineo.exe를 선택해 주세요.');
  const started=performance.now();
  if(file.size!==SOURCE_EXE_SIZE)fail('SOURCE_SIZE','선택한 파일의 크기가 지원 원본 EXE와 다릅니다.',sourceDetails(file.size));
  onProgress({stage:'read',message:'선택한 EXE 읽기',done:0,total:file.size});
  let buffer;
  try{buffer=await file.arrayBuffer();}catch(error){checkAbort(signal);fail('READ_FILE','선택한 EXE를 읽지 못했습니다. 파일을 다시 선택해 주세요.');}
  checkAbort(signal);
  if(!(buffer instanceof ArrayBuffer)||buffer.byteLength!==SOURCE_EXE_SIZE)fail('SOURCE_SIZE','읽은 파일의 크기가 원본 EXE와 다릅니다.',sourceDetails(buffer?.byteLength??null));
  const sourceBytes=new Uint8Array(buffer),hash=await verifySource(sourceBytes,signal,onProgress);
  if(hash!==SOURCE_EXE_SHA256)fail('SOURCE_HASH','선택한 EXE의 SHA-256이 지원 원본과 일치하지 않습니다.',sourceDetails(file.size,hash));
  const entry={path:'Prineo.exe',size:sourceBytes.length,sha256:hash,verified:true,status:'일치'};
  const result={entries:[entry],summary:{filesChecked:1,sourceSize:file.size,targetBytes:file.size,bytesRead:file.size,elapsedMs:Math.round(performance.now()-started),allSelectedHashesMatched:true,uploadedBytes:0},sourceSha256:hash,...sourceDetails(file.size,hash),verified:true,patchVersion:PATCH_VERSION,state:manifest.state};
  return {file,sourceBytes,manifest,profile:manifest.profiles[hash],result};
}
export async function buildPatch(context,{signal,onProgress=()=>{}}={}){
  const manifest=validateManifest(context?.manifest);checkAbort(signal);
  if(!(context.sourceBytes instanceof Uint8Array)||context.sourceBytes.length!==SOURCE_EXE_SIZE)fail('RECHECK','먼저 선택한 원본 EXE를 다시 확인해 주세요.');
  // A private snapshot prevents caller mutation during asynchronous download.
  const source=context.sourceBytes.slice(),sourceHash=await verifySource(source,signal,onProgress);
  if(sourceHash!==SOURCE_EXE_SHA256)fail('SOURCE_HASH','확인한 원본 데이터가 달라졌습니다. EXE를 다시 선택해 주세요.',sourceDetails(source.length,sourceHash));
  const payload=manifest.profiles[SOURCE_EXE_SHA256].payload;
  onProgress({stage:'patch',message:'실행 파일 차분 적용',done:0,total:1});
  const response=await fetch(new URL('../data/'+payload.file,import.meta.url),{method:'GET',credentials:'omit',redirect:'error',signal});
  if(!response.ok)fail('PAYLOAD','차분 데이터를 불러오지 못했습니다.');
  const delta=new Uint8Array(await response.arrayBuffer());checkAbort(signal);
  const patched=await applyPrineoDelta(source,delta,manifest);checkAbort(signal);
  if(patched.length!==TARGET_EXE_SIZE||sha256(patched)!==TARGET_EXE_SHA256)fail('OUTPUT_HASH','완성된 EXE의 SHA-256이 일치하지 않습니다.');
  const output={path:'Prineo.exe',size:patched.length,sha256:TARGET_EXE_SHA256};
  const report={application:'pripara-arcade-patcher',version:APP_VERSION,patchVersion:PATCH_VERSION,processing:'browser-local',uploadedBytes:0,sourceFile:{name:String(context.file?.name??'Prineo.exe'),size:source.length},inputs:[{path:'Prineo.exe',size:source.length,sha256:SOURCE_EXE_SHA256}],outputs:[output],state:manifest.state,verification:'Exact original executable SHA-256 and size checked before patching; compressed delta, decoded delta and final executable SHA-256 checked.'};
  onProgress({stage:'ready',message:'패치된 EXE 저장 준비 완료',done:1,total:1});
  return {blob:new Blob([patched],{type:'application/octet-stream'}),filename:'Prineo.exe',report,changedFiles:[output]};
}
