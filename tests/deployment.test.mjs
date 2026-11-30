import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {verifySite,listFiles} from '../scripts/verify-site.mjs';
import {loadManifest} from '../web/engine/patch.js';
import {SOURCE_EXE_SHA256,SOURCE_EXE_SIZE} from '../web/release.js';

const site=new URL('../web/',import.meta.url);
test('published assets match the active raw EXE release and complete inventory',async()=>{
  const report=await verifySite();
  assert.equal(report.version,'2.0.2');assert.equal(report.patch,'V31');assert.equal(report.patchBytes,5990);
  assert.equal(report.sourceExeSha256,SOURCE_EXE_SHA256);assert.equal(report.sourceExeSize,SOURCE_EXE_SIZE);
  assert.equal(report.inputFormat,'raw-exe');assert.equal(report.outputFormat,'raw-exe');
});

test('all browser module imports and Worker resolve inside project subpaths',async()=>{
  const paths=await listFiles(site),known=new Set(paths);
  const references=[['index.html','./app.js'],['index.html','./style.css'],['app.js','./worker.js'],['engine/patch.js','../data/patch-manifest.json']];
  for(const path of paths.filter(p=>/\.(?:js|mjs)$/.test(p))){
    const text=await readFile(new URL(path,site),'utf8');
    for(const match of text.matchAll(/(?:\bfrom\s*|\bimport\s*\()(['"])(\.[^'"]+)\1/g))references.push([path,match[2]]);
  }
  const m=JSON.parse(await readFile(new URL('data/patch-manifest.json',site),'utf8'));
  for(const p of Object.values(m.profiles))references.push(['engine/patch.js','../data/'+p.payload.file]);
  for(const base of ['https://example.github.io/pripara-arcade-patcher/','https://example.github.io/','http://127.0.0.1:18092/pripara-arcade-patcher/']){
    const root=new URL(base);
    for(const [source,relative] of references){
      assert.ok(relative.startsWith('.'));
      const url=new URL(relative,new URL(source,root));
      assert.equal(url.origin,root.origin);assert.ok(url.pathname.startsWith(root.pathname));
      assert.ok(known.has(url.pathname.slice(root.pathname.length)),source+' -> '+relative);
    }
  }
});

test('manifest requests are credential-free local GETs with no request body',async()=>{
  const previous=globalThis.fetch;let calls=0;
  globalThis.fetch=async(url,options)=>{
    calls++;assert.equal(new URL(url).href,new URL('data/patch-manifest.json',site).href);
    assert.equal(options.method,'GET');assert.equal(options.redirect,'error');assert.equal(options.credentials,'omit');
    assert.equal(options.body,undefined);return new Response(await readFile(url));
  };
  try{assert.equal((await loadManifest()).patchVersion,'V31');assert.equal(calls,1);}
  finally{globalThis.fetch=previous;}
});

test('expected original SHA is visible and the page has only an EXE file picker',async()=>{
  const html=await readFile(new URL('index.html',site),'utf8');
  assert.ok(html.toLowerCase().includes(SOURCE_EXE_SHA256));
  const pickers=html.match(/<input\b[^>]*type="file"[^>]*>/g)||[];
  assert.equal(pickers.length,1);assert.match(pickers[0],/accept="[^"\n]*\.exe/);
  assert.ok(!/<input\b[^>]*id="(?:install-path|patch-settings|patch-exe)"/.test(html));
  assert.ok(!html.includes('wasm-unsafe-eval'));
  assert.ok(!/\bid="download"/.test(html),'The separate bottom save button must be absent');
});

test('Pages publishes web only with checks and no server or installed packages',async()=>{
  const workflow=await readFile(new URL('../.github/workflows/pages.yml',import.meta.url),'utf8');
  assert.match(workflow,/path: web\s/);assert.match(workflow,/needs: build/);assert.match(workflow,/npm run check/);assert.match(workflow,/npm test/);
  assert.ok(!/npm (?:ci|install)|docker|server\.py/.test(workflow));
  const pkg=JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8'));
  assert.equal(pkg.dependencies,undefined);assert.equal(pkg.devDependencies,undefined);
  assert.equal(pkg.scripts['test:archive'],undefined);assert.equal(pkg.scripts['test:exe'],'node tests/real-exe.mjs');
});
