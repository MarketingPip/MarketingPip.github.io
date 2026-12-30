import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { projects } from '../src/projects.mjs';
import { validateSocialCard } from './audit-social-card-contract.mjs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const card=readFileSync(new URL('../assets/imgs/social-card.png',import.meta.url));
const build=read('scripts/build.mjs');
const start=build.indexOf('const stylesheet = '),end=build.indexOf('async function output(');
assert.ok(start>=0&&end>start);
const layout={home:read('index.html'),template:read('src/project-page.html'),header:read('src/layout/header.html'),footer:read('src/layout/footer.html'),menu:read('src/layout/menu.html')};
// Reuse exact build renderer with inert CSS/font content (not production CSS generation); inspect actual emitted complete route heads.
const outputs=vm.runInNewContext(build.slice(start,end)+';[["/",addLayout(replace(home,"<!-- FEATURED_PROJECTS -->",featured),true)],...projects.map(project=>[route(project),addLayout(renderProject(project),false)])]',{...layout,projects,origin:'https://marketingpip.github.io/',URL,css:'/* inert CSS in source-only fixture */',fontCSS:'/* inert fonts in source-only fixture */'});
assert.equal(outputs.length,4);
const url='https://marketingpip.github.io/assets/imgs/social-card.png';
const og='<meta property="og:image" content="'+url+'">';
const tw='<meta name="twitter:image" content="'+url+'">';
const mutate=(html,from,to)=>{assert.equal(html.split(from).length,2);return html.replace(from,to);};
for(const [route,html] of outputs){
 test(route+' exact rendered source head and actual checked-in PNG are valid',()=>validateSocialCard(html,card));
 test(route+' wrong, duplicate, missing or encoded metadata and PNG dimension/header regressions fail closed',()=>{
  for(const tag of [og,tw]){
   assert.throws(()=>validateSocialCard(mutate(html,tag,tag.replace(url,url+'.wrong')),card),/resolve to the local social card/);
   assert.throws(()=>validateSocialCard(mutate(html,tag,''),card),/exactly one/);
   assert.throws(()=>validateSocialCard(mutate(html,tag,tag+tag),card),/exactly one/);
  }
  for(const extra of [og.replace('property="og:image"',"property = 'og:image'"),'<META CONTENT="'+url+'" PROPERTY=og:image>']) assert.throws(()=>validateSocialCard(mutate(html,og,og+extra),card),/exactly one/);
  for(const id of ['og&#58;image','og&#x3a;image','og&colon;image'])assert.throws(()=>validateSocialCard(mutate(html,og,og+og.replace('og:image',id)),card),/encoded static meta identity/);
  assert.throws(()=>validateSocialCard(mutate(html,og,og.replace('property=', 'property="unused" property=')),card),/duplicate static meta attribute/);
  for(const fake of ['<!-- '+og+' -->','<script>const fake = '+JSON.stringify(og)+'</script>','<style>/* '+og+' */</style>',og.replace('property=','data-property=')])assert.throws(()=>validateSocialCard(mutate(html,og,fake),card),/exactly one/);
  for(const [offset,reason] of [[16,/width must match/],[20,/height must match/]]){const wrong=Buffer.from(card);wrong.writeUInt32BE(wrong.readUInt32BE(offset)-1,offset);assert.throws(()=>validateSocialCard(html,wrong),reason);}
  const malformed=Buffer.from(card);malformed[0]=0;assert.throws(()=>validateSocialCard(html,malformed),/valid local PNG IHDR/);
  validateSocialCard(mutate(html,og,"<meta content = '"+url+"' property = 'og:image'>"),card);
  validateSocialCard(mutate(html,og,og+'<!-- '+og+' -->'),card);
 });
 test(route+' malformed earlier raw-text or RCDATA closing tokens cannot hide a second meta',()=>{
  const failures=[];
  for(const name of ['script','style','title']){
   for(const bad of [' x>','/ >','/>','\tdata-x="1">']){
    // A browser leaves the raw element at the first appropriate end token.
    // The second meta is then actual markup, even if later clean end text exists.
    const attack='<'+name+'></'+name+bad+og+'</'+name+'>';
    try { assert.throws(()=>validateSocialCard(mutate(html,og,og+attack),card),/malformed static head raw-text close/); }
    catch(error) { failures.push({name,bad,reason:error.message}); }
   }
   const lookalike='<'+name+'> literal </'+name+'ure> '+og+' </'+name+'>';
   validateSocialCard(mutate(html,og,og+lookalike),card);
   validateSocialCard(mutate(html,og,og+'<'+name+'> ordinary </'+name+' \n>'),card);
  }
  assert.deepEqual(failures,[],'every malformed raw-text close must refuse');
 });

 test(route+' malformed first comment terminator cannot hide a second meta',()=>{
  // HTML comment-start, comment-start-dash, and comment-end-bang states:
  // each malformed token closes the comment; the following meta is markup.
  const failures=[];
  for(const first of ['<!-->','<!--->','<!-- comment --!>']){
   try { assert.throws(()=>validateSocialCard(mutate(html,og,og+first+og+'-->'),card),/malformed static head comment close/); }
   catch(error) { failures.push({first,reason:error.message}); }
  }
  assert.deepEqual(failures,[],'every malformed comment close must refuse');
  validateSocialCard(mutate(html,og,og+'<!-- -->'),card);
  validateSocialCard(mutate(html,og,og+'<!-- ordinary text with > and - > '+og+' -->'),card);
 });

 test(route+' legacy script double-escape cannot hide metadata until after the head',()=>{
  // In a double-escaped script, the apparent </script> transitions to
  // escaped script data rather than ending the element.
  assert.throws(()=>validateSocialCard(mutate(html,og,'<script><!--<script></script>'+og),card),/unsupported static head script comment marker/);
  validateSocialCard(mutate(html,og,og+'<script type="application/ld+json">{"name":"ordinary JSON-LD"}</script>'),card);
 });

}
test('production static audit invokes the exact validator independently for each generated route',()=>{
 const s=read('scripts/audit-static.mjs');
 assert.ok(s.indexOf('for (const [path, html] of docs)')<s.indexOf('validateSocialCard(html, socialCard)'));
 assert.match(s,/readFileSync\('dist\/assets\/imgs\/social-card.png'\)/);
 assert.match(s,/throw new Error\(path \+ ' social card: '/);
});
