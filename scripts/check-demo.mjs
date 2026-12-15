import {chromium,webkit} from 'playwright';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const answer=JSON.parse(readFileSync('.local/private-scenario.json')).rounds[0].questions[0].answer.split(' — ').at(-1);
await Promise.all([chromium,webkit].map(async (engine,i)=>{
 const browser=await engine.launch();
 try {
  const width=i?320:390;
  const page=await browser.newPage({viewport:{width,height:i?568:844},hasTouch:true,isMobile:true});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('response',r=>{if(r.status()>=400)errors.push(r.status()+' '+r.url().split('/').at(-1))});
  await page.goto(process.argv[2]);
  const find=s=>page.locator(s);
  await find('.tv-audio-gate .primary').tap();
  await page.getByText('Телефон',{exact:true}).tap();
  await page.getByText('Отвечать самому',{exact:true}).tap();
  await find('.answer-decisions .primary:enabled').tap({timeout:40000});
  await page.setViewportSize({width,height:330});
  await find('input[name=answer-search]').fill(answer);
  await page.waitForTimeout(300);
  const field=await find('input[name=answer-search]').boundingBox();
  console.log(engine.name(),field,await find('[role=option]').count(),await page.evaluate(()=>document.documentElement.scrollWidth));
  assert(field.y>=-1 && field.y+field.height<=330);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
  await find('[role=option]').first().tap({timeout:3500});
  await page.setViewportSize({width,height:640});
  await find('.answer-submit').tap({timeout:3000});
  await find('.answer-receipt,.answer-revealed').first().waitFor({timeout:3500});
  console.log(engine.name(),await find('.answer-workbench h1').innerText(),errors);
  assert.match(await find('.answer-workbench h1').innerText(),/Угадали|Есть попадание/);
  assert.deepEqual(errors,[]);
 } catch(e){ console.log(engine.name(),e.message);process.exitCode=1; }
 finally {await browser.close()}
}));
