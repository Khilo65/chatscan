#!/usr/bin/env node
/** Synthetic-only capture and mirror regression checks; no device or user scans. */
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { TextDecoder, TextEncoder } from 'node:util';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const { build } = createRequire(path.join(root, 'packages/mcp/package.json'))('esbuild');
const state = { files: new Map(), directories: new Set(['/documents']), renders: 0 };
globalThis.__captureCheck = state;
const mocks = {
  'expo-crypto': `import {createHash} from 'node:crypto'; export const CryptoDigestAlgorithm={SHA256:'sha256'}; export async function digest(a,b){const d=createHash(a).update(b).digest();return d.buffer.slice(d.byteOffset,d.byteOffset+d.byteLength)} export async function digestStringAsync(a,b){return createHash(a).update(b).digest('hex')}`,
  'expo-file-system': `const s=globalThis.__captureCheck; const uri=(xs)=>xs.map(x=>typeof x==='string'?x:x.uri).join('/').replaceAll('//','/'); export const Paths={document:'/documents'};
    export class File {constructor(...xs){this.uri=uri(xs)} get name(){return this.uri.split('/').at(-1)} get exists(){return s.files.has(this.uri)} get size(){return s.files.get(this.uri)?.length??0} async bytes(){return new Uint8Array(s.files.get(this.uri))} async text(){return new TextDecoder().decode(s.files.get(this.uri))} write(x){s.files.set(this.uri,typeof x==='string'?new TextEncoder().encode(x):new Uint8Array(x))} copy(to){to.write(s.files.get(this.uri))} delete(){s.files.delete(this.uri)}}
    export class Directory {constructor(...xs){this.uri=uri(xs)} get name(){return this.uri.split('/').at(-1)} get exists(){return s.directories.has(this.uri)} create(){const parts=this.uri.split('/'); for(let i=2;i<=parts.length;i++)s.directories.add(parts.slice(0,i).join('/'))} list(){const p=this.uri+'/';return [...[...s.directories].filter(x=>x.startsWith(p)&&!x.slice(p.length).includes('/')).map(x=>new Directory(x)),...[...s.files.keys()].filter(x=>x.startsWith(p)&&!x.slice(p.length).includes('/')).map(x=>new File(x))]} delete(){s.directories.delete(this.uri)}}`,
  'expo-image-manipulator': `export const SaveFormat={JPEG:'jpeg'}; export const ImageManipulator={manipulate(){return {async renderAsync(){globalThis.__captureCheck.renders++;return {async saveAsync(){const uri='/tmp/normalized';globalThis.__captureCheck.files.set(uri,new Uint8Array([255,216,255,217,1]));return {uri,width:3000,height:4000}},release(){}}}}}}`,
  'react-native': `export const AppState={currentState:'active',addEventListener(){return {remove(){}}}}; export const Image={getSize(uri,ok){ok(3000,4000)}}`,
  expo: `export function requireOptionalNativeModule(){return null}`,
};
const compiled = await build({
  stdin: { contents: `export {pairingHost} from './apps/mobile/src/lib/wifi.ts'; export {prepareCapture,jpegOrientation} from './apps/mobile/src/lib/images.ts'; export {mirrorSyncFolder} from './apps/mobile/src/lib/sync.ts'; export {buildDocumentManifest} from './apps/mobile/src/lib/manifest.ts'; export {CaptureManifest} from './packages/schema/src/capture.ts'`, resolveDir: root },
  bundle: true, platform: 'node', format: 'esm', write: false,
  plugins: [{ name: 'native-stubs', setup(b) {
    b.onResolve({ filter: /^(expo-crypto|expo-file-system|expo-image-manipulator|react-native|expo)$/ }, a => ({path:a.path,namespace:'native'}));
    b.onLoad({filter:/.*/,namespace:'native'}, a=>({contents:mocks[a.path]}));
    b.onResolve({filter:/^@chatscan\/schema$/}, ()=>({path:path.join(root,'packages/schema/src/index.ts')}));
  }}],
});
const {pairingHost,prepareCapture,jpegOrientation,mirrorSyncFolder,buildDocumentManifest,CaptureManifest} = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString('base64')}`);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const jpeg = new Uint8Array([255,216,255,217]);
state.files.set('/input.jpg',jpeg);
const page = await prepareCapture({uri:'/input.jpg',width:4032,height:3024});
assert.equal(state.renders,0,'ordinary camera JPEG never invokes image processing');
assert.equal(page.width,4032);
assert.equal(page.blobHash,sha(jpeg));
assert.deepEqual(state.files.get(page.source.localUri),jpeg);
const rotated = new Uint8Array(40); const v=new DataView(rotated.buffer);
rotated.set([255,216,255,225,0,34,69,120,105,102,0,0,73,73,42,0,8,0,0,0,1,0]);
v.setUint16(22,0x112,true);v.setUint16(24,3,true);v.setUint32(26,1,true);v.setUint16(30,6,true);rotated.set([255,217],38);
assert.equal(jpegOrientation(rotated),6);
state.files.set('/rotated.jpg',rotated);
const upright = await prepareCapture({uri:'/rotated.jpg',width:4000,height:3000});
assert.equal(state.renders,1); assert.equal(upright.source.orientation,6);
assert.deepEqual(state.files.get(upright.source.localUri),rotated);
state.files.set('/input.png',new Uint8Array([137,80,78,71,13,10,26,10]));
const png = await prepareCapture({uri:'/input.png',width:4032,height:3024});
assert.equal(png.source.mime,'image/png'); assert.equal(png.mime,'image/jpeg');
assert.deepEqual(state.files.get(png.source.localUri),state.files.get('/input.png'));
const document = {id:'doc-001',projectId:'project-001',name:'Document 1',status:'finished',pageIds:[page.blobHash,png.blobHash]};
const mirror = {storeId:'synthetic-source-test',projects:[{id:'project-001',name:'Synthetic',documentIds:['doc-001']}],documents:[document],pages:{[page.blobHash]:page,[png.blobHash]:png},session:{id:'capture-synthetic'}};
const request=()=>({state:mirror,syncToICloud:false,reportICloudStatus(){throw new Error('local mode must not call cloud')}});
await mirrorSyncFolder(request());
const prefix='/documents/ChatScan/project-001/doc-001/';
const manifestPath=prefix+'manifest.json';
const first=state.files.get(manifestPath);
const manifest=JSON.parse(new TextDecoder().decode(first));
assert.equal(CaptureManifest.safeParse(manifest).success,true);
assert.equal(manifest.pages[0].quality.assessed,false);
assert.equal(manifest.pages[0].source.localUri,undefined);
const bad=JSON.parse(JSON.stringify(manifest));bad.pages[0].source.fileName='../source.jpg';
assert.equal(CaptureManifest.safeParse(bad).success,false);
const mismatch=JSON.parse(JSON.stringify(manifest));mismatch.pages[0].source.fileName='b'.repeat(64)+'.jpg';
assert.equal(CaptureManifest.safeParse(mismatch).success,false);
assert.deepEqual(state.files.get(prefix+'originals/'+png.source.fileName),state.files.get('/input.png'));
state.files.set(prefix+'transcript.md',new TextEncoder().encode('agent output'));
const external=new TextEncoder().encode(JSON.stringify({...manifest,note:'external change'}));state.files.set(manifestPath,external);
document.finishedAt='2026-01-01T00:00:00Z';
await assert.rejects(mirrorSyncFolder(request()),/manifest was edited outside/);
assert.deepEqual(state.files.get(manifestPath),external);
assert.equal(new TextDecoder().decode(state.files.get(prefix+'transcript.md')),'agent output');
assert.ok([...state.files.keys()].some(p=>p.startsWith(prefix+'sync-conflicts/phone-')));
mirror.documents=[];await mirrorSyncFolder(request());
assert.deepEqual(state.files.get(manifestPath),external,'external manifest survives app withdrawal');
const legacy={...page};delete legacy.source;
const oldManifest=buildDocumentManifest(document,[legacy],mirror.session);
assert.equal('source' in oldManifest.pages[0],false);
assert.equal('assessed' in oldManifest.pages[0].quality,false);
assert.equal(CaptureManifest.safeParse(oldManifest).success,true);
console.log('PASS synthetic capture: byte-exact JPEG/PNG/EXIF sources, zero JPEG transforms, normalized compatibility view; mirror source copy, legacy compatibility, conflict retention and agent output preservation.');
const pairing = host => 'chatscan://pair?endpoint='+encodeURIComponent('https://'+host+':4321')+'&fingerprint='+'a'.repeat(64)+'&token='+'b'.repeat(43);
for (const host of ['192.168.1.2','100.64.0.0','100.100.10.20','100.127.255.255']) assert.equal(pairingHost(pairing(host)),host+':4321');
for (const host of ['100.63.255.255','100.128.0.0','8.8.8.8']) assert.throws(()=>pairingHost(pairing(host)));
console.log('PASS Wi-Fi pairing UI accepts shared-address network boundaries and refuses public/neighbor ranges.');
delete globalThis.__captureCheck;
