// With a running simulator and Playwright on NODE_PATH: node scripts/check-ui.cjs
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
(async () => {
  fs.mkdirSync('shots', {recursive:true});
  const browser = await chromium.launch({channel:'chrome', headless:true});
  const errors = [];
  try {
    const pages = [];
    for (const [port,width,colorScheme] of [[8181,390,'light'],[8183,320,'dark'],[8182,1024,'light']]) {
      const page = await browser.newPage({viewport:{width,height:780},colorScheme});
      page.on('pageerror', e => {console.error(e);errors.push(e.message)});
      await page.goto('http://127.0.0.1:'+port);
      await page.waitForSelector('#nlinks.live');
      await page.click('#unreadOnly');
      await page.getByText('Show all chats').click();
      await page.click('#nlinks');
      await page.waitForSelector('#net.on');
      await page.click('#back');
      await page.waitForSelector('#chats.on');
      await page.fill('#q','no-matches-xyz');
      await page.getByText('Show all chats').click();
      assert.equal(await page.inputValue('#q'),'');
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      await page.screenshot({path:'shots/inbox-'+width+'.png'});
      pages.push(page);
    }
    const [a,c] = pages;

    const id=(await (await c.request.get('http://127.0.0.1:8183/api/snapshot')).json()).self.id;
    await c.click('#unreadOnly');
    await a.locator('#convos button.chat').filter({has:a.locator('b').filter({hasText:id.slice(0,4)})}).first().click();
    const msg='Hi from the other side '+Date.now();
    await a.fill('#dmText',msg);
    await a.click('#dmBtn');
    await c.locator('#convos button.chat').filter({hasText:msg}).click();
    await c.locator('#convo.on').getByText(msg,{exact:true}).first().waitFor();
    await c.screenshot({path:'shots/relay.png'});
    await c.click('#back');
    await c.getByText('All caught up').waitFor();
    assert.deepEqual(errors,[]);
    console.log('PASS browser, search, navigation, two-hop message and unread clearing');
  } finally {await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
