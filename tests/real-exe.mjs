// Local-only integration. The operator supplies an original file; it is never
// committed, uploaded or executed, and no game/reader process is accessed.
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {runInNewContext} from 'node:vm';
import {performance} from 'node:perf_hooks';
import * as engine from '../web/engine/patch.js';
import {SOURCE_EXE_SHA256,SOURCE_EXE_SIZE,TARGET_EXE_SHA256,TARGET_EXE_SIZE} from '../web/release.js';

const path=process.argv[2];
if(!path){console.error('Usage: npm run test:exe -- <original.exe>');process.exit(2);}
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const original=new Uint8Array(await readFile(path)),originalHash=digest(original);
assert.equal(original.length,SOURCE_EXE_SIZE);assert.equal(originalHash,SOURCE_EXE_SHA256);
const m=JSON.parse(await readFile(new URL('../web/data/patch-manifest.json',import.meta.url),'utf8'));
const file=(bytes,name='Prineo.exe')=>({name,size:bytes.length,lastModified:1,
  arrayBuffer:async()=>bytes.slice().buffer});
const downloads=[],previous=globalThis.fetch,start=performance.now();
globalThis.fetch=async(url,options)=>{
  const u=new URL(url),data=new URL('../web/data/',import.meta.url);
  assert.equal(u.protocol,'file:');assert.ok(u.href.startsWith(data.href));
  assert.equal(options.method,'GET');assert.equal(options.redirect,'error');assert.equal(options.credentials,'omit');
  assert.equal(options.body,undefined);downloads.push(u.pathname.split('/').pop());
  return new Response(await readFile(u));
};
const passed=[];
function check(name,condition=true){assert.ok(condition,name);passed.push(name);}
try{
  const context=await engine.inspectInput(file(original),m);
  check('exact original is verified before patching',context.result.verified&&context.result.actualSha256===SOURCE_EXE_SHA256);
  assert.equal(downloads.length,0);
  const result=await engine.buildPatch(context);
  const output=new Uint8Array(await result.blob.arrayBuffer());
  check('raw executable output name and MIME',result.filename==='Prineo.exe'&&result.blob.type==='application/octet-stream');
  check('one executable output without ZIP or sidecar',result.changedFiles.length===1&&result.changedFiles[0].path==='Prineo.exe');
  check('entire patched file matches pinned V31 hash and size',output.length===TARGET_EXE_SIZE&&digest(output)===TARGET_EXE_SHA256);
  check('output is PE bytes rather than ZIP wrapping',output[0]===0x4d&&output[1]===0x5a);
  check('source memory retained',digest(original)===originalHash&&digest(context.sourceBytes)===originalHash);
  check('no file content upload',result.report.uploadedBytes===0);
  assert.deepEqual(downloads,['prineo-base-to-v31.ppd.gz']);

  const altered=original.slice();altered[altered.length-1]^=1;
  let before=downloads.length;
  await assert.rejects(engine.inspectInput(file(altered),m),e=>e.code==='SOURCE_HASH'&&e.actualSha256===digest(altered)&&e.expectedSha256===SOURCE_EXE_SHA256);
  check('same-size altered executable is rejected before payload download',downloads.length===before);
  await assert.rejects(engine.inspectInput(file(original.subarray(0,-1)),m),e=>e.code==='SOURCE_SIZE');
  check('truncated executable is rejected');
  await assert.rejects(engine.inspectInput(file(output),m),e=>e.code==='SOURCE_SIZE');
  check('already-patched executable is rejected as an original');
  context.sourceBytes[0]^=1;before=downloads.length;
  await assert.rejects(engine.buildPatch(context),e=>e.code==='SOURCE_HASH');
  check('modified verified cache is rechecked before payload download',downloads.length===before);
  context.sourceBytes[0]^=1;

  const ctl=new AbortController(),pending={...file(original),arrayBuffer:async()=>{
    ctl.abort();return original.slice().buffer;
  }};
  await assert.rejects(engine.inspectInput(pending,m,{signal:ctl.signal}),e=>e.name==='AbortError');
  check('cancellation during a read prevents verification');

  // Run the real worker control logic with real engine functions. Only the
  // browser transport object is represented by this message collector.
  const workerSource=(await readFile(new URL('../web/worker.js',import.meta.url),'utf8')).replace(/^import\s+\{[^}]+\}\s+from\s+['"][^'"]+['"];\s*/, '');
  const messages=[],self={postMessage:value=>messages.push(value)};
  runInNewContext(workerSource,{self,AbortController,loadManifest:engine.loadManifest,
    inspectInput:engine.inspectInput,buildPatch:engine.buildPatch});
  const send=async(type,requestId,selected)=>{messages.length=0;await self.onmessage({data:{type,requestId,file:selected}});return messages.filter(x=>x.type!=='progress');};
  let replies=await send('init',1);
  check('worker publishes pinned original identity',replies.at(-1)?.type==='ready'&&replies.at(-1)?.expectedSha256===SOURCE_EXE_SHA256);
  replies=await send('build',2,file(original));
  check('worker refuses build before inspection',replies.at(-1)?.code==='RECHECK');
  replies=await send('inspect',3,file(original));
  check('worker verifies supplied original',replies.at(-1)?.type==='inspected');
  replies=await send('build',4,file(original,'different.exe'));
  check('worker rejects changed selection identity',replies.at(-1)?.code==='RECHECK');
  replies=await send('clear',5);
  assert.equal(replies.at(-1)?.type,'cleared');
  replies=await send('build',6,file(original));
  check('clearing selection clears cached verification',replies.at(-1)?.code==='RECHECK');
  await send('inspect',7,file(original));
  replies=await send('inspect',8,file(altered));
  check('worker surfaces actual hash on a mismatch',replies.at(-1)?.code==='SOURCE_HASH'&&replies.at(-1)?.actualSha256===digest(altered));
  replies=await send('build',9,file(original));
  check('failed inspection invalidates a prior successful cache',replies.at(-1)?.code==='RECHECK');
  await send('inspect',10,file(original));
  replies=await send('build',11,file(original));
  const completed=replies.at(-1);
  check('actual worker completes the approved raw executable workflow',completed?.type==='complete'&&completed?.filename==='Prineo.exe');
  check('actual worker output is the exact V31 executable',completed.blob.type==='application/octet-stream'&&digest(new Uint8Array(await completed.blob.arrayBuffer()))===TARGET_EXE_SHA256);

  check('original file on disk is unchanged',digest(await readFile(path))===originalHash);
  const directory=new URL('../.local-tests/',import.meta.url);await mkdir(directory,{recursive:true});
  await writeFile(new URL('Prineo.exe',directory),output);
  const proof={passed:true,application:'pripara-arcade-patcher',version:m.applicationVersion,
    patchVersion:m.patchVersion,inputKind:'raw-exe',outputKind:'raw-exe',
    inputBytes:original.length,inputSha256:originalHash,outputBytes:output.length,outputSha256:digest(output),
    outputFilename:result.filename,outputMime:result.blob.type,outputs:result.report.outputs,
    uploadedBytes:0,sourceMemoryUnchanged:true,sourceFileUnchanged:true,downloads,
    checks:passed,checkCount:passed.length,elapsedMs:Math.round(performance.now()-start),
    gameExecuted:false,browserUiTested:false,
    scope:'Actual supplied original EXE -> whole-file SHA gate -> raw V31 EXE; real worker control flow and selected-source/cache rejection; no game execution or browser UI claim.'};
  await writeFile(new URL('real-exe-proof.json',directory),JSON.stringify(proof,null,2)+'\n');
  console.log(JSON.stringify(proof,null,2));
}finally{globalThis.fetch=previous;}
