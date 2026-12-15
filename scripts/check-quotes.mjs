import {chromium} from 'playwright';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const questions=JSON.parse(readFileSync('.local/private-scenario.json')).rounds.find(r=>r.id==='words').questions;
const browser=await chromium.launch();
try {
  const page=await browser.newPage({viewport:{width:1440,height:940}});
  await page.addInitScript(()=>{
    const real=Date.now, start=real();
    Date.now=()=>start+(real()-start)*6;
  });
  await page.goto(process.argv[2]);
  await page.waitForSelector('.tour-progress');
  await page.goto(new URL('/#/tour?demo=1&round=words',process.argv[2]).href);
  await page.waitForSelector('.tour-heading p:text("Заданий — 6.")',{timeout:6000});
  await page.locator('.tv-audio-gate .primary').click();
  for(const q of questions){
    await page.waitForFunction(text=>document.querySelector('.tv-quote-words')?.textContent===text,q.phrase,{timeout:10000});
    assert.equal(await page.locator('.answer-quote').innerText(),q.phrase);
    assert.equal(await page.locator('.answer-workbench [role=timer]').count(),0);
    if(q.id==='words-05') {
      await page.waitForFunction(h=>document.querySelector('.tv-question-heading p')?.textContent===h,q.joker,{timeout:4000});
      assert((await page.locator('.answer-context').innerText()).includes(q.joker));
    }
    console.log(q.id,'TV + phone OK');
  }
} finally {await browser.close()}
