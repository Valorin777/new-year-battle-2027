import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { chromium, webkit } from '@playwright/test';
const root=resolve('dist');
const base='/new-year-battle-2027/';
const types={'.html':'text/html','.css':'text/css','.js':'application/javascript','.woff2':'font/woff2','.svg':'image/svg+xml','.txt':'text/plain'};
const server=createServer(async(req,res)=>{try{const u=new URL(req.url,'http://localhost');if(!u.pathname.startsWith(base)){res.writeHead(404).end();return}const file=resolve(root,decodeURIComponent(u.pathname.slice(base.length))||'index.html');if(!file.startsWith(root+sep)){res.writeHead(403).end();return}const data=await readFile(file);res.writeHead(200,{'Content-Type':types[extname(file)]||'application/octet-stream'});res.end(data)}catch{res.writeHead(404).end()}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const url='http://127.0.0.1:'+server.address().port+base;
const errors=[];const results=[];let assertions=0;
const check=(ok,name)=>{assert.ok(ok,name);assertions++};
const track=p=>{p.on('pageerror',e=>errors.push(e.message));p.on('response',r=>{if(r.status()>=400)errors.push(r.status()+' '+r.url())})};
const browser=await chromium.launch();let safari;
await mkdir('docs/previews',{recursive:true});
try{
 const page=await browser.newPage({viewport:{width:1600,height:1000},reducedMotion:'reduce'});track(page);
 await page.goto(url);await page.locator('#tab-tangerine').focus();await page.keyboard.press('ArrowRight');check(await page.locator('#tab-disco').evaluate(el=>el===document.activeElement),'Keyboard tab focus');
 check(await page.locator('.direction.active').count()===1,'Only one active direction');check(await page.locator('#motion').isDisabled(),'System reduced motion respected');
 for(const design of ['tangerine','disco','evergreen']){
  await page.goto(url+'?design='+design);const f=page.frameLocator('#preview');
  await f.locator('.intro').waitFor({state:'visible'});
  for(const scene of ['round','winner','intro']){
   await page.locator('[data-scene='+scene+']').click();await f.locator('.'+scene).waitFor({state:'visible'});check(await f.locator('.'+scene).isVisible(),design+' '+scene+' transition');
  }
  await page.locator('[data-surface=phone]').click();await f.locator('#buzzer').waitFor();check(await page.locator('.scene-tabs').isHidden(),'TV buttons hidden in phone mode');
  await f.locator('#buzzer').focus();await page.keyboard.press('Enter');await f.locator('#buzzer.captured').waitFor();check(await f.locator('#buzzer').evaluate(el=>el===document.activeElement),design+' buzzer keyboard focus');
  await page.keyboard.press('Enter');check(await f.locator('#buzzer.captured').count()===0,design+' reset');
  await f.locator('[data-power=joker]').click();check(await f.locator('[data-power=joker]').getAttribute('aria-pressed')==='true',design+' ability');
  results.push(design+': three scenes, phone capture/reset/ability and keyboard focus');
 }
 const capture=await browser.newPage({viewport:{width:1920,height:1080},reducedMotion:'reduce'});track(capture);
 for(const design of ['tangerine','disco','evergreen']){
  for(const scene of ['intro','round','winner']){
   await capture.goto(url+'concepts/'+design+'.html?scene='+scene+'&motion=reduced');await capture.evaluate(()=>document.fonts.ready);await capture.screenshot({path:'docs/previews/'+design+'-'+scene+'.png'});check(await capture.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),design+' '+scene+' no horizontal overflow');
  }
  await capture.goto(url+'concepts/'+design+'.html?surface=phone&motion=reduced');await capture.evaluate(()=>document.fonts.ready);await capture.screenshot({path:'docs/previews/'+design+'-phone.png'});
  await capture.setViewportSize({width:3840,height:2160});await capture.goto(url+'concepts/'+design+'.html?scene=round&motion=reduced');check(await capture.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),design+' 4K width');await capture.setViewportSize({width:1920,height:1080});
 }
 await page.setViewportSize({width:390,height:844});
 for(const design of ['tangerine','disco','evergreen']){
  await page.goto(url+'?design='+design+'&surface=phone');await page.frameLocator('#preview').locator('#buzzer').click();check(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),design+' mobile gallery no overflow');
 }
 await page.setViewportSize({width:1600,height:1000});await page.goto(url);await page.frameLocator('#preview').locator('.intro').waitFor();await page.evaluate(()=>document.fonts.ready);await page.screenshot({path:'docs/previews/festive-gallery.png',fullPage:true});
 safari=await webkit.launch();const iphone=await safari.newPage({viewport:{width:393,height:852},deviceScaleFactor:3,isMobile:true,hasTouch:true,reducedMotion:'reduce'});track(iphone);
 for(const design of ['tangerine','disco','evergreen']){await iphone.goto(url+'concepts/'+design+'.html?surface=phone&motion=reduced');await iphone.locator('#buzzer').tap();await iphone.locator('#buzzer.captured').waitFor();check(await iphone.locator('#buzzer.captured').count()===1,design+' WebKit touch');check(await iphone.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),design+' WebKit width');}
 check(errors.length===0,'No JavaScript or HTTP errors: '+errors.join('; '));
 const report={checkedAt:new Date().toISOString(),scope:'Three festive design studies, not the complete game',assertions,results,browsers:['Chromium','WebKit'],errors};
 await writeFile('docs/festive-verification.json',JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
}finally{await safari?.close();await browser.close();await new Promise(r=>server.close(r));}
