import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch();
try {
  const page=await browser.newPage({viewport:{width:1366,height:850}});
  const errors=[], tracks=new Set(), images=new Set();
  page.on('pageerror',e=>errors.push(e.message));
  page.on('response',r=>{
    if(r.status()>=400) errors.push(r.status()+' '+r.url().split('/').at(-1));
    if(r.url().includes('/api/media/')) tracks.add(r.url());
    if(r.url().includes('/figures/')) images.add(r.url());
  });
  // Accelerate only the browser under test. Keep actual media loading and Web Audio decoding.
  await page.addInitScript(()=>{
    const real=Date.now, start=real(), factor=20;
    Date.now=()=>start+(real()-start)*factor;
    const interval=window.setInterval.bind(window);
    window.setInterval=(callback,delay,...args)=>interval(callback,delay===120?10:delay,...args);
    const stop=AudioBufferSourceNode.prototype.stop;
    AudioBufferSourceNode.prototype.stop=function(time){
      const now=this.context.currentTime;
      return stop.call(this,time>now?now+(time-now)/factor:time);
    };
  });
  await page.goto(process.argv[2]);
  await page.locator('.tv-audio-gate .primary').click();
  const seen=new Set(), scored=new Set(), stages=new Set(), timer=new Set();
  for(let i=0;i<3200;i++){
    const label=await page.locator('.tour-progress').innerText({timeout:3000});
    const number=label.match(/Задание (\d+)/)?.[1];
    if(i%150===0) console.log(i,label,seen.size,scored.size);
    if(number)seen.add(number);
    if(number==='1' && label.includes('Капитаны')) {
      const row=await page.evaluate(()=>({
        stage:document.querySelector('.tv-hint-ruler .active')?.textContent,
        clock:document.querySelector('.tv-hint-ruler [role=timer]')?.textContent,
        teams:document.querySelectorAll('.tv-frame .show-score-team').length,
        extra:document.querySelectorAll('.tv-team-receipts').length
      }));
      if(row.stage) stages.add(row.stage);
      if(row.clock) timer.add(row.clock);
      if(row.stage) assert.equal(row.teams,3);
      assert.equal(row.extra,0);
    }
    if(number && label.includes('Баллы'))scored.add(number);
    if(label.includes('Просмотр завершён'))break;
    if(errors.length || label.includes('Продолжите просмотр'))throw Error(JSON.stringify([label,errors,await page.locator('.tv-audio-error').allInnerTexts()]));
    await page.waitForTimeout(45);
  }
  console.log({seen:seen.size,scored:scored.size,tracks:tracks.size,images:images.size,errors});
  console.log([...stages],timer.size);
  assert.deepEqual([...stages],['1 с','2 с','3 с','5 с']);
  assert([...timer].every(value=>!value.includes('До подсказки')));
  assert.equal(seen.size,44);
  assert.equal(scored.size,44);
  assert.equal(tracks.size,30);
  assert.equal(images.size,8);
  assert(await page.locator('.tour-finished').isVisible());
}finally{await browser.close()}
