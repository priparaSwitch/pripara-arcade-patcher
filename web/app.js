// The selected EXE stays in a local Worker. Only bundled patch assets are fetched.
import {APP_VERSION,PATCH_VERSION,SOURCE_EXE_SHA256,SOURCE_EXE_SIZE,TARGET_EXE_SHA256,TARGET_EXE_SIZE} from './release.js';

const $=selector=>document.querySelector(selector);
const state={file:null,revision:0,sequence:0,ready:false,busy:false,worker:null,active:null,
  verifiedRevision:-1,inspection:null,resultUrl:null,phase:'boot',lastStage:''};
const downloadUrls=new Map();

function size(bytes){
  if(!Number.isFinite(bytes)||bytes<0)return '확인 중';
  return bytes>=1e6?`${(bytes/1e6).toFixed(1)} MB`:`${bytes.toLocaleString()} B`;
}
function status(message,kind=''){$('#status').textContent=message;$('#status').className=kind;}
function sourceStatus(message,kind=''){$('#source-status').textContent=message;$('#source-status').className='archive-status '+kind;}
function log(message,kind=''){
  const item=document.createElement('li');item.textContent=message;item.className=kind;
  const list=$('#log');list.append(item);while(list.children.length>80)list.firstElementChild.remove();
  list.scrollTop=list.scrollHeight;
}
function clearResult(){
  // An already started download keeps its URL briefly even if the form resets.
  state.resultUrl=null;$('#result').hidden=true;
  $('#result-hash').textContent='';$('#result-message').textContent='';$('#output-size').textContent='검사 후 표시';
}
function clearVerification(){
  state.verifiedRevision=-1;state.inspection=null;clearResult();
  $('#actual-hash').textContent=state.file?'검사 대기':'선택 후 표시';$('#actual-hash').className='hash-value';
}
function refresh(){
  const verified=state.file&&state.verifiedRevision===state.revision;
  $('#source-file').disabled=state.busy;
  $('#verify').disabled=state.busy||!state.ready||!state.file;
  $('#build').disabled=state.busy||!state.ready||!verified;
  $('#cancel').hidden=!state.busy;
  $('#source-size').textContent=state.file?size(state.file.size):'선택 안 함';
  $('#verify').textContent=verified?'원본 다시 확인':'원본 확인';
}
function showActualHash(data,kind){
  const actual=typeof data?.actualSha256==='string'?data.actualSha256:null;
  if(actual){$('#actual-hash').textContent=actual;$('#actual-hash').className='hash-value '+kind;}
  else if(Number.isFinite(data?.actualSize)&&data.actualSize!==SOURCE_EXE_SIZE){
    $('#actual-hash').textContent='파일 크기 불일치 · SHA-256 검사 생략';$('#actual-hash').className='hash-value error';
  }else{$('#actual-hash').textContent='확인하지 못함';$('#actual-hash').className='hash-value error';}
}
function fail(message,code='',details={}){
  const knownHash=details.actualSha256||state.inspection?.actualSha256;
  state.busy=false;state.active=null;state.verifiedRevision=-1;state.inspection=null;state.phase='error';
  clearResult();showActualHash({...details,actualSha256:knownHash},'error');$('#progress').value=0;$('#state-badge').textContent='확인 필요';
  sourceStatus(message,'error');status(message,'error');log(message,'error');refresh();
}
function progress(data){
  const labels={verify:'원본 확인',hash:'SHA-256 확인',read:'EXE 읽기',patch:'EXE 패치',download:'차분 준비',output:'결과 확인'};
  $('#state-badge').textContent=labels[data.stage]||'처리 중';
  const percent=Number.isFinite(data.percent)?data.percent:
    Number.isFinite(data.total)&&data.total>0&&Number.isFinite(data.done)?100*data.done/data.total:null;
  if(percent===null)$('#progress').removeAttribute('value');else $('#progress').value=Math.max(0,Math.min(100,percent));
  if(data.message)status(data.message);
  if(data.stage!==state.lastStage&&data.message){log(data.message);state.lastStage=data.stage;}
}
function releaseDownload(url){
  const timer=downloadUrls.get(url);
  if(timer!==undefined)clearTimeout(timer);
  downloadUrls.delete(url);URL.revokeObjectURL(url);
  if(state.resultUrl===url)state.resultUrl=null;
}
function downloadExe(blob){
  const link=document.createElement('a');
  const url=URL.createObjectURL(blob);
  downloadUrls.set(url,setTimeout(()=>releaseDownload(url),60000));
  try{
    link.href=url;link.download='Prineo.exe';link.hidden=true;
    document.body.append(link);link.click();return url;
  }catch(error){releaseDownload(url);throw error;}
  finally{link.remove();}
}
function complete(data){
  const blob=data.blob;
  const outputs=data.report?.outputs||data.changedFiles||[];
  const output=outputs[0];
  if(!(blob instanceof Blob)||data.filename!=='Prineo.exe'||outputs.length!==1||
     output?.sha256!==TARGET_EXE_SHA256||output.size!==TARGET_EXE_SIZE||blob.size!==TARGET_EXE_SIZE){
    fail('완성된 EXE의 검사 정보를 확인하지 못했습니다. 원본을 다시 확인해 주세요.');return;
  }
  const seconds=Math.max(0,(performance.now()-state.active.startedAt)/1000);
  clearResult();
  $('#result-hash').textContent=output.sha256;$('#output-size').textContent=size(blob.size);
  $('#result').hidden=false;$('#progress').value=100;
  state.busy=false;state.active=null;state.phase='complete';
  sourceStatus('원본 SHA-256 일치 · 패치 완료','success');
  log('완성 EXE SHA-256 확인 완료','success');refresh();
  try{state.resultUrl=downloadExe(blob);}
  catch{
    $('#state-badge').textContent='다운로드 확인';
    $('#result-message').textContent='패치는 완료됐지만 자동 다운로드를 시작하지 못했습니다.';
    status('브라우저의 다운로드 설정을 확인한 뒤 EXE 패치하기를 다시 눌러 주세요.','error');
    log('자동 다운로드를 시작하지 못했습니다.','error');return;
  }
  $('#result-message').textContent=`${size(blob.size)} · 처리 ${seconds.toFixed(1)}초. Prineo.exe 다운로드를 시작했습니다.`;
  $('#state-badge').textContent='다운로드 시작';
  status('패치와 검증을 마치고 EXE 다운로드를 시작했습니다. 브라우저의 다운로드 목록을 확인해 주세요.','success');
  log('패치된 Prineo.exe 다운로드 시작','success');
}
function terminateWorker(){
  state.worker?.terminate();state.worker=null;state.ready=false;state.active=null;state.busy=false;
}
function startWorker(){
  const instance=new Worker(new URL('./worker.js',import.meta.url),{type:'module'});state.worker=instance;
  instance.onmessage=({data})=>{
    if(state.worker!==instance||!data||typeof data.type!=='string')return;
    if(data.type==='ready'){
      if(data.applicationVersion!==APP_VERSION||data.expectedSha256!==SOURCE_EXE_SHA256||data.expectedSize!==SOURCE_EXE_SIZE||
         data.source?.sha256!==SOURCE_EXE_SHA256||data.source?.size!==SOURCE_EXE_SIZE||data.version!==PATCH_VERSION){
        terminateWorker();fail('화면과 패치 데이터의 기준이 다릅니다. 새로고침 후 다시 시도해 주세요.');return;
      }
      state.ready=true;$('#launch-help').hidden=true;
      if(!state.busy){
        $('#state-badge').textContent=state.phase==='cancelled'?'취소됨':'검사 대기';$('#progress').value=0;
        status(state.file?'선택한 EXE를 확인할 준비가 되었습니다.':'원본 Prineo.exe를 선택해 주세요.');
      }
      refresh();if(state.file&&state.phase==='selected')inspect();return;
    }
    if(data.type==='error'&&!state.active&&!state.ready){
      terminateWorker();fail(data.message||'패치 기준표를 불러오지 못했습니다.',data.code,data);return;
    }
    if(data.requestId!==state.active?.id||state.active?.revision!==state.revision)return;
    if(data.type==='progress'){progress(data);return;}
    if(data.type==='error'){fail(data.message||'선택한 EXE를 처리하지 못했습니다.',data.code,data);return;}
    if(data.type==='inspected'&&state.active.type==='inspect'){
      const result=data.result||{};
      if(result.verified!==true||result.actualSha256!==SOURCE_EXE_SHA256||result.actualSize!==SOURCE_EXE_SIZE||
         result.expectedSha256!==SOURCE_EXE_SHA256||result.expectedSize!==SOURCE_EXE_SIZE){
        fail('선택한 EXE의 SHA-256이 지원 원본과 일치하지 않습니다.','SOURCE_HASH',result);return;
      }
      state.inspection=result;state.verifiedRevision=state.revision;state.busy=false;state.active=null;state.phase='verified';
      showActualHash(result,'success');$('#progress').value=100;$('#state-badge').textContent='원본 일치';
      sourceStatus('지원 원본의 크기·SHA-256이 일치합니다. EXE 패치를 진행할 수 있습니다.','success');
      status('원본 확인 완료 · EXE 패치하기를 눌러 주세요.','success');log('원본 SHA-256 일치','success');refresh();return;
    }
    if(data.type==='complete'&&state.active.type==='build')complete(data);
  };
  instance.onerror=()=>{
    if(state.worker!==instance)return;
    terminateWorker();fail('처리기를 준비하거나 EXE를 처리하는 중 오류가 발생했습니다. 선택 및 결과 정리 후 다시 시도해 주세요.');
  };
  instance.postMessage({type:'init'});
}
function inspect(){
  if(state.busy||!state.ready||!state.file)return;
  clearVerification();state.busy=true;state.phase='inspect';state.lastStage='';
  state.active={id:++state.sequence,type:'inspect',revision:state.revision,startedAt:performance.now()};
  $('#actual-hash').textContent='확인 중…';$('#progress').removeAttribute('value');$('#state-badge').textContent='원본 확인';
  sourceStatus('선택한 EXE의 크기·SHA-256을 확인하고 있습니다.');status('원본 EXE를 이 브라우저에서 확인합니다.');
  log('원본 EXE 확인 시작');refresh();
  state.worker.postMessage({type:'inspect',requestId:state.active.id,file:state.file});
}
$('#source-file').addEventListener('change',()=>{
  terminateWorker();state.file=$('#source-file').files[0]||null;state.revision++;state.phase=state.file?'selected':'idle';
  clearVerification();$('#progress').value=0;$('#state-badge').textContent='준비';
  $('#source-name').textContent=state.file?`${state.file.name} · ${size(state.file.size)}`:'EXE 파일을 선택하세요';
  $('#source-name').classList.toggle('selected',!!state.file);
  sourceStatus(state.file?'패처를 준비한 뒤 원본 EXE를 확인합니다.':'파일을 선택하면 SHA-256을 자동으로 확인합니다.');
  try{startWorker();}catch{fail('패처를 준비하지 못했습니다. 웹 서버 주소와 브라우저를 확인해 주세요.');}
  refresh();
});
$('#verify').addEventListener('click',inspect);
$('#build').addEventListener('click',()=>{
  if(state.busy||!state.ready||!state.file||state.verifiedRevision!==state.revision)return;
  clearResult();state.busy=true;state.phase='build';state.lastStage='';
  state.active={id:++state.sequence,type:'build',revision:state.revision,startedAt:performance.now()};
  $('#progress').removeAttribute('value');$('#state-badge').textContent='패치 준비';
  status('확인한 원본에 패치를 적용하고 완성 EXE를 검사합니다.');log('EXE 패치 시작');refresh();
  state.worker.postMessage({type:'build',requestId:state.active.id,file:state.file});
});
$('#cancel').addEventListener('click',()=>{
  if(!state.busy)return;
  state.worker?.postMessage({type:'cancel',requestId:state.active?.id});terminateWorker();
  state.phase='cancelled';clearVerification();$('#progress').value=0;$('#state-badge').textContent='취소됨';
  sourceStatus('작업을 취소했습니다. 원본 확인을 눌러 다시 진행할 수 있습니다.');
  status('작업을 취소하고 처리 중이던 데이터를 해제했습니다. 원본은 그대로 유지됩니다.');log('작업 취소');
  try{startWorker();}catch{fail('처리기를 다시 준비하지 못했습니다. 새로고침해 주세요.');}refresh();
});
$('#clear').addEventListener('click',()=>{
  terminateWorker();state.file=null;state.revision++;state.phase='idle';clearVerification();
  $('#source-file').value='';$('#source-name').textContent='EXE 파일을 선택하세요';$('#source-name').classList.remove('selected');
  $('#log').replaceChildren();$('#progress').value=0;$('#state-badge').textContent='준비';
  sourceStatus('파일을 선택하면 SHA-256을 자동으로 확인합니다.');status('선택한 원본과 작업 결과를 정리했습니다.');
  try{startWorker();}catch{fail('처리기를 다시 준비하지 못했습니다. 새로고침해 주세요.');}refresh();
});
window.addEventListener('beforeunload',()=>{terminateWorker();for(const url of [...downloadUrls.keys()])releaseDownload(url);});

$('#expected-hash').textContent=SOURCE_EXE_SHA256;$('#expected-size').textContent=SOURCE_EXE_SIZE.toLocaleString()+' 바이트';
$('#target-hash').textContent=TARGET_EXE_SHA256;$('#web-version').textContent=`웹패처 ${APP_VERSION} · 게임 패치 ${PATCH_VERSION}`;
refresh();
if(location.protocol==='file:'){
  state.phase='error';status('웹 서버 주소로 접속해 주세요. index.html을 직접 여는 방식은 지원하지 않습니다.','error');
}else if(!globalThis.Worker||!globalThis.Blob||!globalThis.URL?.createObjectURL||!globalThis.File){
  state.phase='error';status('이 브라우저는 필요한 파일 처리를 지원하지 않습니다. PC의 Chrome 또는 Edge에서 열어 주세요.','error');
}else{
  try{startWorker();}catch{fail('패처를 준비하지 못했습니다. 웹 서버 주소와 브라우저를 확인해 주세요.');}
}
