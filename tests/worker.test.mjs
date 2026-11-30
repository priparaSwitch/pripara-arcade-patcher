import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';

test('clear/new inspection wins over a late canceled inspection without stale cache or error',async()=>{
  const source=(await readFile(new URL('../web/worker.js',import.meta.url),'utf8')).replace(/^import\s+\{[^}]+\}\s+from\s+['"][^'"]+['"];\s*/,'');
  const pending=new Map(),messages=[],self={postMessage:message=>messages.push(message)};
  const manifest={applicationVersion:'synthetic',patchVersion:'synthetic',source:{sha256:'a'.repeat(64),size:10}};
  runInNewContext(source,{self,AbortController,loadManifest:async()=>manifest,
    // Explicit delayed engine boundaries; the actual engine and real-file SHA
    // checks are covered separately by test:exe.
    inspectInput:file=>new Promise(resolve=>pending.set(file.name,()=>resolve({file,result:{verified:true,name:file.name}}))),
    buildPatch:async context=>({filename:'Prineo.exe',verifiedFile:context.file.name})});
  const a={name:'synthetic-a.exe',size:10,lastModified:1},b={name:'synthetic-b.exe',size:10,lastModified:2};
  const tick=()=>new Promise(resolve=>setTimeout(resolve,0));
  const old=self.onmessage({data:{type:'inspect',requestId:1,file:a}});
  await tick();assert.ok(pending.has(a.name));
  await self.onmessage({data:{type:'clear',requestId:2}});
  const current=self.onmessage({data:{type:'inspect',requestId:3,file:b}});
  await tick();assert.ok(pending.has(b.name));
  pending.get(b.name)();await current;
  assert.equal(messages.find(x=>x.requestId===3)?.type,'inspected');
  pending.get(a.name)();await old;
  assert.equal(messages.filter(x=>x.requestId===1).length,0,'Canceled work must not publish stale success/error');
  await self.onmessage({data:{type:'build',requestId:4,file:b}});
  const result=messages.find(x=>x.requestId===4);
  assert.equal(result?.type,'complete');assert.equal(result?.verifiedFile,b.name);
});
