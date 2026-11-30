// Actual UI controller with synthetic DOM/Worker boundaries. Browser download
// permission and file contents are verified separately; no game is executed.
import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {APP_VERSION,PATCH_VERSION,SOURCE_EXE_SHA256,SOURCE_EXE_SIZE,TARGET_EXE_SHA256,TARGET_EXE_SIZE} from '../web/release.js';

const html=await readFile(new URL('../web/index.html',import.meta.url),'utf8');
const source=(await readFile(new URL('../web/app.js',import.meta.url),'utf8'))
  .replace(/^import\s+\{[^}]+\}\s+from\s+['"][^'"]+['"];\s*/m,'')
  .replaceAll('import.meta.url',JSON.stringify('https://example.test/pripara-arcade-patcher/app.js'));
const validBlob=new Blob([new Uint8Array(TARGET_EXE_SIZE)],{type:'application/octet-stream'});
const cases=[];
function scenario(name,body){test(name,async()=>{try{await body();cases.push({name,passed:true});}catch(error){cases.push({name,passed:false});throw error;}});}

function harness(){
  const ids=new Map(),workers=[],downloads=[],created=[],revoked=[],timers=new Map(),windowEvents=new Map();let nextTimer=1,downloadFailure=false;
  class Element{
    constructor(tag='div'){this.tagName=tag.toUpperCase();this.children=[];this.listeners=new Map();this.attributes=new Map();this.style={};this.hidden=false;this.disabled=false;this.textContent='';this.value='';this.files=[];this.parentNode=null;this.className='';this.classList={toggle:()=>{},add:()=>{},remove:()=>{}};}
    addEventListener(name,callback){this.listeners.set(name,callback);}
    setAttribute(name,value){this.attributes.set(name,String(value));this[name]=String(value);}
    removeAttribute(name){this.attributes.delete(name);delete this[name];}
    append(...nodes){for(const node of nodes){node.parentNode=this;this.children.push(node);}}
    appendChild(node){this.append(node);return node;}
    replaceChildren(...nodes){this.children=[];this.append(...nodes);}
    remove(){if(this.parentNode)this.parentNode.children=this.parentNode.children.filter(node=>node!==this);this.parentNode=null;}
    click(){if(this.tagName==='A'){if(downloadFailure)throw new Error('Synthetic download failure');downloads.push({href:this.href,filename:this.download,attached:!!this.parentNode});}this.listeners.get('click')?.({target:this,preventDefault(){}});}
    get firstElementChild(){return this.children[0]||null;}
  }
  for(const match of html.matchAll(/\bid="([^"\n]+)"/g))ids.set('#'+match[1],new Element());
  const document={querySelector:selector=>ids.get(selector)||null,createElement:tag=>new Element(tag),body:new Element('body')};
  class FakeWorker{
    constructor(){this.messages=[];this.terminated=false;workers.push(this);}
    postMessage(message){this.messages.push(message);}
    terminate(){this.terminated=true;}
    emit(data){this.onmessage?.({data});}
  }
  class FakeFile{constructor(name='Prineo.exe'){this.name=name;this.size=SOURCE_EXE_SIZE;this.lastModified=1;}}
  class FakeURL extends URL{
    static createObjectURL(blob){const value='blob:synthetic/'+(created.length+1);created.push({value,blob});return value;}
    static revokeObjectURL(value){revoked.push(value);}
  }
  const window={addEventListener:(name,callback)=>windowEvents.set(name,callback)};
  const setTimer=(callback,delay=0)=>{const id=nextTimer++;timers.set(id,{callback,delay:Number(delay)});return id;};
  runInNewContext(source,{document,window,Worker:FakeWorker,File:FakeFile,Blob,URL:FakeURL,
    performance:{now:()=>1000},location:{protocol:'https:'},setTimeout:setTimer,clearTimeout:id=>timers.delete(id),
    APP_VERSION,PATCH_VERSION,SOURCE_EXE_SHA256,SOURCE_EXE_SIZE,TARGET_EXE_SHA256,TARGET_EXE_SIZE},{timeout:5000});
  const element=name=>{const value=ids.get('#'+name);assert.ok(value,'Expected UI element '+name);return value;};
  const fire=(name,type='click')=>element(name).listeners.get(type)?.({target:element(name),preventDefault(){}});
  const latest=()=>workers.at(-1);
  const ready=(worker=latest())=>worker.emit({type:'ready',applicationVersion:APP_VERSION,version:PATCH_VERSION,
    expectedSha256:SOURCE_EXE_SHA256,expectedSize:SOURCE_EXE_SIZE,source:{sha256:SOURCE_EXE_SHA256,size:SOURCE_EXE_SIZE}});
  function select(name='Prineo.exe'){element('source-file').files=[new FakeFile(name)];fire('source-file','change');ready();return latest();}
  function verify(worker=latest()){
    const request=worker.messages.findLast(message=>message.type==='inspect');assert.ok(request);
    worker.emit({type:'inspected',requestId:request.requestId,result:{verified:true,actualSha256:SOURCE_EXE_SHA256,actualSize:SOURCE_EXE_SIZE,expectedSha256:SOURCE_EXE_SHA256,expectedSize:SOURCE_EXE_SIZE}});
  }
  function build(){fire('build');const worker=latest();const request=worker.messages.findLast(message=>message.type==='build');assert.ok(request);return {worker,request};}
  function complete(job,changes={}){
    job.worker.emit({type:'complete',requestId:job.request.requestId,filename:'Prineo.exe',blob:validBlob,
      report:{outputs:[{path:'Prineo.exe',size:TARGET_EXE_SIZE,sha256:TARGET_EXE_SHA256}]},...changes});
  }
  function flushTimers(maximum=Infinity){for(const [id,timer] of [...timers])if(timer.delay<=maximum){timers.delete(id);timer.callback();}}
  return {element,fire,select,verify,build,complete,ready,latest,workers,downloads,created,revoked,timers,windowEvents,document,flushTimers,setDownloadFailure:value=>{downloadFailure=value;}};
}

scenario('UI starts without a save button and downloads only after a verified build',()=>{
  assert.ok(!/\bid="download"/.test(html));const h=harness();h.ready();assert.equal(h.downloads.length,0);assert.equal(h.element('build').disabled,true);
  h.select();h.verify();assert.equal(h.downloads.length,0);assert.equal(h.element('build').disabled,false);
  h.complete(h.build());assert.equal(h.downloads.length,1);assert.equal(h.downloads[0].filename,'Prineo.exe');assert.equal(h.downloads[0].href,h.created[0].value);
  assert.equal(h.element('result-hash').textContent,TARGET_EXE_SHA256);assert.equal(h.element('result').hidden,false);
  assert.match(h.element('result-message').textContent,/다운로드를 시작/);assert.ok(!/저장(?:을)? 완료/.test(h.element('result-message').textContent));
  assert.ok(!h.document.body.children.some(node=>node.tagName==='A'),'Temporary download anchor must be removed');
});
scenario('A duplicate completion cannot download the same build twice',()=>{
  const h=harness();h.select();h.verify();const job=h.build();h.complete(job);h.complete(job);assert.equal(h.downloads.length,1);assert.equal(h.created.length,1);
});
scenario('Repeated build clicks while busy enqueue one request and one download',()=>{
  const h=harness();h.select();h.verify();const job=h.build();h.fire('build');h.fire('build');assert.equal(job.worker.messages.filter(message=>message.type==='build').length,1);h.complete(job);assert.equal(h.downloads.length,1);
});
scenario('Canceled work cannot start an automatic download when its old callback arrives',()=>{
  const h=harness();h.select();h.verify();const job=h.build();h.fire('cancel');h.complete(job);assert.equal(h.downloads.length,0);assert.equal(h.created.length,0);assert.equal(job.worker.terminated,true);
});
scenario('Clearing a pending build invalidates its later completion',()=>{
  const h=harness();h.select();h.verify();const job=h.build();h.fire('clear');h.complete(job);assert.equal(h.downloads.length,0);assert.equal(h.element('build').disabled,true);
});
scenario('Changing selection rejects an old completion and allows only the newly verified build',()=>{
  const h=harness();h.select('first.exe');h.verify();const old=h.build();h.select('second.exe');h.complete(old);assert.equal(h.downloads.length,0);h.verify();h.complete(h.build());assert.equal(h.downloads.length,1);
});
scenario('Worker error invalidates the build and cannot be followed by a stale successful download',()=>{
  const h=harness();h.select();h.verify();const job=h.build();job.worker.emit({type:'error',requestId:job.request.requestId,message:'Synthetic failure'});h.complete(job);assert.equal(h.downloads.length,0);assert.equal(h.element('build').disabled,true);
});
scenario('Invalid filename hash size multiple outputs or non-Blob never download',()=>{
  const small=new Blob(['synthetic']);const variants=[{filename:'other.exe'},
    {report:{outputs:[{size:TARGET_EXE_SIZE,sha256:'0'.repeat(64)}]}},
    {blob:small,report:{outputs:[{size:small.size,sha256:TARGET_EXE_SHA256}]}},
    {report:{outputs:[{size:TARGET_EXE_SIZE-1,sha256:TARGET_EXE_SHA256}]}},
    {report:{outputs:[{size:TARGET_EXE_SIZE,sha256:TARGET_EXE_SHA256},{size:1,sha256:TARGET_EXE_SHA256}]}},{blob:{size:TARGET_EXE_SIZE}}];
  for(const variant of variants){const h=harness();h.select();h.verify();h.complete(h.build(),variant);assert.equal(h.downloads.length,0);assert.equal(h.created.length,0);}
});
scenario('A second explicit build of the same verified file may download once again',()=>{
  const h=harness();h.select();h.verify();h.complete(h.build());h.complete(h.build());assert.equal(h.downloads.length,2);assert.equal(h.created.length,2);
});
scenario('A download exception releases its URL and permits a fresh explicit retry',()=>{
  const h=harness();h.select();h.verify();h.setDownloadFailure(true);const failed=h.build();h.complete(failed);assert.equal(h.downloads.length,0);assert.equal(h.revoked.length,1);assert.equal(h.timers.size,0);assert.equal(h.element('build').disabled,false);assert.ok(!h.document.body.children.some(node=>node.tagName==='A'));
  h.setDownloadFailure(false);h.complete(h.build());h.complete(failed);assert.equal(h.downloads.length,1);assert.equal(h.created.length,2);
});
scenario('Clearing or selecting again does not immediately revoke a download already started',()=>{
  const h=harness();h.select();h.verify();h.complete(h.build());const url=h.created[0].value;h.fire('clear');h.select('another.exe');assert.equal(h.downloads.length,1);assert.ok(!h.revoked.includes(url));
  h.flushTimers(60000);assert.equal(h.revoked.filter(value=>value===url).length,1);assert.equal(h.downloads.length,1);
});
scenario('Leaving the page releases every pending URL and cancels their cleanup timers',()=>{
  const h=harness();h.select();h.verify();h.complete(h.build());h.complete(h.build());h.windowEvents.get('beforeunload')();assert.equal(new Set(h.revoked).size,2);assert.equal(h.timers.size,0);h.flushTimers();assert.equal(h.revoked.length,2);
});
scenario('A ready message for another application version cannot authorize a build',()=>{
  const h=harness();const worker=h.latest();worker.emit({type:'ready',applicationVersion:'synthetic-old',version:PATCH_VERSION,expectedSha256:SOURCE_EXE_SHA256,expectedSize:SOURCE_EXE_SIZE,source:{sha256:SOURCE_EXE_SHA256,size:SOURCE_EXE_SIZE}});assert.equal(worker.terminated,true);assert.equal(h.downloads.length,0);assert.equal(h.element('build').disabled,true);
});

after(async()=>{
  const directory=new URL('../.local-tests/',import.meta.url);await mkdir(directory,{recursive:true});
  await writeFile(new URL('ui-proof.json',directory),JSON.stringify({passed:cases.length===13&&cases.every(row=>row.passed),caseCount:cases.length,cases,actualUiSource:true,syntheticDomAndWorker:true,realBrowser:false,gameExecuted:false},null,2)+'\n');
});
