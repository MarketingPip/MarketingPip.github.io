import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import * as contract from './audit-hosted-chrome-contract.mjs';
const { expectedHostedChrome, validateHostedSandbox, validateHostedLighthouseBrowser, observeHostedSandbox, hostedChromePath, requireNewHostedProofPath, writeHostedSandboxProof, readHostedSandboxProof } = contract;
const version='159.0.8154.58';
const job={nonce:'ab'.repeat(32),runId:'52648503235',runAttempt:'2',sha:'849b76359289e0b976b30650df4fb7b2fc1316ff'};
const env={CHROME_PATH:hostedChromePath,AUDIT_CHROME_VERSION:version,AUDIT_SANDBOX_NONCE:job.nonce,GITHUB_RUN_ID:job.runId,GITHUB_RUN_ATTEMPT:job.runAttempt,GITHUB_SHA:job.sha};
const expected={executable:hostedChromePath,version,...job};
const proof=()=>({...job,executable:hostedChromePath,version,product:'Chrome/'+version,evaluation:'You are adequately sandboxed.',rows:[['Layer 1 Sandbox','Namespace'],['PID namespaces','Yes'],['Network namespaces','Yes'],['Seccomp-BPF sandbox','Yes']]});
test('fixed hosted location and measured full version reject arbitrary paths and malformed version',()=>{
 for(const env of [{},{CHROME_PATH:'/usr/bin/chromium',AUDIT_CHROME_VERSION:version},{CHROME_PATH:hostedChromePath,AUDIT_CHROME_VERSION:'159'}, {CHROME_PATH:hostedChromePath,AUDIT_CHROME_VERSION:version+' beta'}])assert.throws(()=>expectedHostedChrome(env));
 assert.deepEqual(expectedHostedChrome(env),expected);
 assert.equal(expected.executable,'/opt/google/chrome/chrome');
});
test('fresh workflow identity is mandatory and malformed or missing hosted metadata refuses',()=>{
 for(const [key,invalid] of [['AUDIT_SANDBOX_NONCE','ab'],['GITHUB_RUN_ID','0'],['GITHUB_RUN_ATTEMPT','02'],['GITHUB_SHA','not-a-sha']]){
  assert.throws(()=>expectedHostedChrome({...env,[key]:undefined}));
  assert.throws(()=>expectedHostedChrome({...env,[key]:invalid}));
 }
});
test('same Chrome path/version and positive flags from a different nonce/run/attempt/SHA are stale',()=>{
 const failures=[];
 for(const [field,value] of [['nonce','cd'.repeat(32)],['runId','52648503236'],['runAttempt','1'],['sha','e'.repeat(40)]]){
  for(const [caseName,actual,expect] of [
   ['mismatch',{...proof(),[field]:value},expected],
   ['missing proof',{...proof(),[field]:undefined},expected],
   ['missing both',{...proof(),[field]:undefined},{...expected,[field]:undefined}],
  ]) {
   try{assert.throws(()=>validateHostedSandbox(actual,expect),/current-job identity/);}
   catch(e){failures.push({field,caseName,reason:e.message});}
  }
 }
 assert.deepEqual(failures,[],'every stale or missing job identity must refuse');
 assert.deepEqual(validateHostedSandbox(proof(),expected),proof());
});
test('actual fresh proof file admission, immutable exclusive write, stale read, and preexisting/dangling path refusal',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'portfolio-hosted-proof-'));
 try {
  const file=join(dir,'proof.json');
  requireNewHostedProofPath(file);
  assert.throws(()=>readHostedSandboxProof(file,expected),/ENOENT/);
  await writeHostedSandboxProof(file,proof(),expected);
  assert.deepEqual(readHostedSandboxProof(file,expected),proof());
  const original=readFileSync(file);
  assert.throws(()=>requireNewHostedProofPath(file),/already exists/);
  await assert.rejects(writeHostedSandboxProof(file,{...proof(),product:'HeadlessChrome/'+version},expected),{code:'EEXIST'});
  assert.deepEqual(readFileSync(file),original);
  for(const [field,value] of [['nonce','cd'.repeat(32)],['runId','52648503236'],['runAttempt','3'],['sha','f'.repeat(40)]])
   assert.throws(()=>readHostedSandboxProof(file,{...expected,[field]:value}),/current-job identity/);
  const dang=join(dir,'dangling.json');symlinkSync(join(dir,'missing.json'),dang);
  assert.throws(()=>requireNewHostedProofPath(dang),/already exists/);
  await assert.rejects(writeHostedSandboxProof(dang,proof(),expected),{code:'EEXIST'});
  assert.throws(()=>readHostedSandboxProof(dang,expected),/regular file/);
  const concurrent=join(dir,'concurrent.json');
  const outcomes=await Promise.allSettled([writeHostedSandboxProof(concurrent,proof(),expected),writeHostedSandboxProof(concurrent,{...proof(),product:'HeadlessChrome/'+version},expected)]);
  assert.equal(outcomes.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(outcomes.filter(x=>x.status==='rejected'&&x.reason.code==='EEXIST').length,1);
  assert.equal(readHostedSandboxProof(concurrent,expected).nonce,job.nonce);
 } finally { rmSync(dir,{recursive:true,force:true}); }
});
test('actual evidence contract fails closed for each absent/incorrect sandbox bit and identity',()=>{
 assert.equal(validateHostedSandbox(proof(),expected).version,version);
 const base=proof();
 for(const [key,value] of [['executable','/tmp/chrome'],['version','159.0.0.0'],['product','Chrome/159.0.0.0'],['evaluation','You are NOT adequately sandboxed.']])assert.throws(()=>validateHostedSandbox({...base,[key]:value},expected));
 for(const row of base.rows){
  assert.throws(()=>validateHostedSandbox({...base,rows:base.rows.filter(x=>x!==row)},expected));
  assert.throws(()=>validateHostedSandbox({...base,rows:base.rows.map(x=>x===row?[x[0],'No']:x)},expected));
 }
 assert.throws(()=>validateHostedSandbox({...base,rows:[...base.rows,base.rows[0]]},expected));
 assert.equal(validateHostedSandbox({...base,rows:[['Layer 1 Sandbox','SUID'],...base.rows.slice(1)]},expected).version,version);
});
test('actual internal-page observer uses only exact Chrome internal URLs and CDP version; cleanup on refusal',async()=>{
 const calls=[];
 let browserVersion=version,bad=false;
 const page={current:'',async goto(url){calls.push(url);this.current=url;},url(){return this.current;},async waitForFunction(){},
  locator(selector){return {async textContent(){return selector==='#evaluation'?(bad?'You are NOT adequately sandboxed.':proof().evaluation):hostedChromePath;},async evaluateAll(){return proof().rows;}};}};
 const context={async route(){calls.push('http guard');},async routeWebSocket(){calls.push('ws guard');},
  async newPage(){calls.push('new page');return page;},async newCDPSession(){return {async send(method){assert.equal(method,'Browser.getVersion');return {product:'Chrome/'+version};},async detach(){}};},async close(){calls.push('close');}};
 const browser={async newContext(opts){assert.deepEqual(opts,{serviceWorkers:'block'});return context;},version(){return browserVersion;}};
 assert.deepEqual((await observeHostedSandbox(browser,expected)),proof());
 assert.deepEqual(calls,['http guard','ws guard','new page','chrome://sandbox/','chrome://version/','close']);
 calls.length=0;bad=true;await assert.rejects(observeHostedSandbox(browser,expected),/sandbox evaluation/);assert.equal(calls.at(-1),'close');
 bad=false;browserVersion='159.0.0.0';await assert.rejects(observeHostedSandbox(browser,expected),/browser.version identity/);
});
test('actual Lighthouse raw report host UAs must match full or reduced version, not an emulation identity',()=>{
 const report=(ua,host=ua)=>({userAgent:ua,environment:{hostUserAgent:host,networkUserAgent:'Chrome/999.0.0.0'}});
 const reduced='Mozilla/5.0 HeadlessChrome/159.0.0.0 Safari/537.36';
 for(const ua of [reduced,'Mozilla/5.0 Chrome/'+version+' Safari/537.36'])assert.equal(validateHostedLighthouseBrowser(report(ua),expected).userAgent,ua);
 for(const ua of ['Chrome/161.0.0.0','Chrome/159.0.8154.59','Chrome/159.0.0.0 Chrome/159.0.0.0','',undefined])assert.throws(()=>validateHostedLighthouseBrowser(report(reduced,ua??''),expected));
 assert.throws(()=>validateHostedLighthouseBrowser({userAgent:reduced},expected));
});
test('Lighthouse UA Chrome product token must end exactly at a standard delimiter, not a numeric or prerelease suffix',()=>{
 const report=(ua,host=ua)=>({userAgent:ua,environment:{hostUserAgent:host}});
 const reduced='Mozilla/5.0 HeadlessChrome/159.0.0.0 Safari/537.36';
 for(const ua of ['Chrome/159.0.0.0','Chrome/'+version,'Mozilla/5.0 (HeadlessChrome/159.0.0.0)','Mozilla/5.0; Chrome/'+version+'; Safari/537.36'])validateHostedLighthouseBrowser(report(ua),expected);
 const failures=[];
 for(const token of ['Chrome/159.0.0.0.999','Chrome/'+version+'.999','HeadlessChrome/159.0.0.0-beta','Chrome/'+version+'beta','Chrome/159.0.0.0-beta.1','Chrome/159.0.0.0/extra','Chrome/159.0.0.0 Chrome/']){
  for(const row of [report(token,reduced),report(reduced,token)]){
   try{assert.throws(()=>validateHostedLighthouseBrowser(row,expected));}catch(e){failures.push({token,reason:e.message});}
  }
 }
 assert.deepEqual(failures,[],'every malformed Chrome product token must refuse');
});
test('workflow uses preinstalled stable channel, same exact executable and actual ordinary sandbox evidence before quality runs',()=>{
 const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
 const workflow=read('.github/workflows/quality.yaml'), browser=read('scripts/audit-browser.mjs'), lighthouse=read('scripts/audit-lighthouse-hosted.mjs');
 assert.match(workflow,/runs-on: ubuntu-26\.04/);
 assert.match(workflow,/export CHROME_PATH=\/opt\/google\/chrome\/chrome/);
 assert.match(workflow,/test -r \/etc\/apparmor\.d\/chrome/);
 assert.doesNotMatch(workflow,/playwright install|sudo |sysctl|apparmor_restrict/);
 assert.match(browser,/channel: 'chrome'/);assert.match(browser,/chromiumSandbox: true/);
 assert.ok(browser.indexOf('observeHostedSandbox(browser, expectedChrome)')<browser.indexOf('for (const width'));
 assert.match(browser,/chrome-sandbox\.json/);
 assert.ok(lighthouse.indexOf('readHostedSandboxProof(sandboxPath, expectedChrome)')<lighthouse.indexOf('spawnSync(process.execPath'));
 assert.ok(browser.indexOf('requireNewHostedProofPath(sandboxPath)')<browser.indexOf('chromium.launch('));
 assert.match(browser,/writeHostedSandboxProof\(sandboxPath, sandboxProof, expectedChrome\)/);
 assert.match(workflow,/AUDIT_SANDBOX_NONCE=.*randomBytes\(32\)/);
 assert.match(workflow,/export AUDIT_SANDBOX_NONCE/);
 assert.doesNotMatch(workflow,/GITHUB_ENV|GITHUB_OUTPUT/);
 assert.match(workflow,/test ! -e .*chrome-sandbox\.json/);
 assert.match(workflow,/test ! -L .*chrome-sandbox\.json/);
 assert.match(lighthouse,/validateHostedLighthouseBrowser\(report, expectedChrome\)/);
 assert.doesNotMatch(browser+lighthouse,/--no-sandbox|--disable-setuid-sandbox/);
});


test('actual hosted shell version preflight accepts Chrome stable separator, refuses malformed output and command failure',()=>{
 const lines=readFileSync(new URL('../.github/workflows/quality.yaml',import.meta.url),'utf8').split('\n');
 const start=lines.findIndex(l=>/^\s*(?:if ! )?version_line=/.test(l));
 const end=lines.findIndex((l,i)=>i>start&&l.includes("printf 'Hosted Google Chrome:"));
 assert.ok(start>=0&&end>start,'exact hosted version preflight block');
 const block=lines.slice(start,end+1).map(l=>l.slice(10)).join('\n');
 // Only the exact preflight shell fragment executes, using an inert shell
 // function in place of system Chrome. No browser executable or network.
 const run=(output,code=0)=>spawnSync('bash',['-e','-o','pipefail','-c',
  'fake_chrome() { test "$1" = --version; printf "%s\\n" "$FAKE_VERSION_OUTPUT"; return "$FAKE_VERSION_EXIT"; }\nCHROME_PATH=fake_chrome\n'+block],{
   encoding:'utf8',env:{...process.env,FAKE_VERSION_OUTPUT:output,FAKE_VERSION_EXIT:String(code)}
  });
 for(const output of ['Google Chrome '+version,'Google Chrome '+version+' ']){
  const r=run(output);assert.equal(r.status,0,r.stderr);
  assert.equal(r.stdout,'Hosted Google Chrome: '+version+'\n');
 }
 for(const output of ['Google Chrome '+version+'  ','Google Chrome '+version+'\t','Google Chrome '+version+' beta','Google Chrome '+version+' extended','Google Chrome '+version+'.999',' Chromium '+version,'Chromium '+version,'Google Chrome '+version+'\nextra','']){
  const r=run(output);assert.notEqual(r.status,0);assert.match(r.stderr,/unsupported stable format/);
  assert.doesNotMatch(r.stdout,/Hosted Google Chrome:/);
 }
 const failure=run('Google Chrome '+version,7);
 assert.notEqual(failure.status,0);assert.match(failure.stderr,/version probe failed/);
 assert.doesNotMatch(failure.stdout,/Hosted Google Chrome:/);
});
