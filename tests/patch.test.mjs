import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {validateManifest,inspectInput,buildPatch} from '../web/engine/patch.js';
import {SOURCE_EXE_SHA256,SOURCE_EXE_SIZE,TARGET_EXE_SHA256} from '../web/release.js';
import {Sha256} from '../web/engine/hash.js';
const manifest=()=>readFile(new URL('../web/data/patch-manifest.json',import.meta.url),'utf8').then(JSON.parse);

test('source integrity identity is the one explicitly supported original',async()=>{
  assert.equal(SOURCE_EXE_SHA256,'73ac687bf7335b368c61f4bc294bad3ad3ef5f864de9a6874c1e6e5732d80d49');
  assert.equal(SOURCE_EXE_SIZE,19831808);
  const m=validateManifest(await manifest());
  assert.deepEqual(Object.keys(m.profiles),[SOURCE_EXE_SHA256]);
  assert.equal(m.source.sha256,SOURCE_EXE_SHA256);assert.equal(m.source.size,SOURCE_EXE_SIZE);
  assert.deepEqual(m.outputPaths,['Prineo.exe']);
  for(const key of ['targets','dependencyChecks','companionCopies','configRulesFile','cameraPolicy'])assert.equal(m[key],undefined);
});

test('old or altered release, original identity and extra profile manifests fail closed',async()=>{
  for(const change of [m=>m.schemaVersion=1,m=>m.applicationVersion='1.5.2',m=>m.patchVersion='V29',
    m=>m.source.sha256='0'.repeat(64),m=>m.source.size++,m=>m.exe.sha256='0'.repeat(64),
    m=>m.profiles['f'.repeat(64)]=m.profiles[SOURCE_EXE_SHA256],m=>m.profiles[SOURCE_EXE_SHA256].source.size++]){
    const m=await manifest();change(m);assert.throws(()=>validateManifest(m));
  }
});

test('wrong-size input is rejected before reading its bytes or downloading anything',async()=>{
  let reads=0,downloads=0;const previous=globalThis.fetch;
  globalThis.fetch=async()=>{downloads++;throw new Error('Unexpected download');};
  try{
    const file={name:'synthetic.exe',size:SOURCE_EXE_SIZE-1,arrayBuffer:async()=>{reads++;return new ArrayBuffer(0);}};
    await assert.rejects(inspectInput(file,await manifest()),e=>e.expectedSha256===SOURCE_EXE_SHA256&&e.expectedSize===SOURCE_EXE_SIZE&&e.actualSize===file.size);
    assert.equal(reads,0);assert.equal(downloads,0);
  }finally{globalThis.fetch=previous;}
});

test('same-size unknown binary reports actual SHA and cannot reach patch downloads',async()=>{
  const bytes=new Uint8Array(SOURCE_EXE_SIZE);bytes.set([0x4d,0x5a]);
  const expectedActual=new Sha256().update(bytes).digest();
  let downloads=0;const previous=globalThis.fetch;
  globalThis.fetch=async()=>{downloads++;throw new Error('Unexpected download');};
  try{
    const file={name:'synthetic.exe',size:bytes.length,arrayBuffer:async()=>bytes.buffer.slice(0)};
    await assert.rejects(inspectInput(file,await manifest()),e=>e.expectedSha256===SOURCE_EXE_SHA256&&e.actualSha256===expectedActual);
    assert.equal(downloads,0);
  }finally{globalThis.fetch=previous;}
});

test('canceled inspection does not read or download and cannot build',async()=>{
  const ctl=new AbortController();ctl.abort();let reads=0;
  const file={name:'synthetic.exe',size:SOURCE_EXE_SIZE,arrayBuffer:async()=>{reads++;return new ArrayBuffer(0);}};
  await assert.rejects(inspectInput(file,await manifest(),{signal:ctl.signal}),e=>e.name==='AbortError');
  assert.equal(reads,0);
  await assert.rejects(buildPatch(null));
});

test('unverified or modified cached bytes cannot download a payload',async()=>{
  const m=await manifest();let downloads=0;const previous=globalThis.fetch;
  globalThis.fetch=async()=>{downloads++;throw new Error('Unexpected download');};
  try{
    for(const result of [{verified:false},{verified:true}]){
      await assert.rejects(buildPatch({manifest:m,sourceBytes:new Uint8Array(SOURCE_EXE_SIZE),result}));
    }
    assert.equal(downloads,0);
  }finally{globalThis.fetch=previous;}
});

test('bundled payload identity remains V30 and no complete EXE is published',async()=>{
  const m=await manifest(),profile=m.profiles[SOURCE_EXE_SHA256];
  const packed=new Uint8Array(await readFile(new URL('../web/data/'+profile.payload.file,import.meta.url)));
  assert.equal(packed.length,profile.payload.size);assert.equal(new Sha256().update(packed).digest(),profile.payload.sha256);
  assert.equal(m.exe.sha256,TARGET_EXE_SHA256);assert.ok(packed.length<100000);
});
