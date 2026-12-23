// WebKit substitutes loopback TCP for Core Bluetooth. Run against a fresh local simulator.
const {webkit} = require('playwright');
const net = require('node:net');
const assert = require('node:assert/strict');
const {pathToFileURL} = require('node:url');
(async () => {
  const browser = await webkit.launch();
  let link;
  try {
    const page = await browser.newPage({viewport:{width:393,height:852},hasTouch:true,isMobile:true});
    page.setDefaultTimeout(18000);
    const errors = [];
    page.on('pageerror',e=>{errors.push(e.message); console.error(e.message)});
    page.on('console',m=>{if(m.type()==='error')console.error(m.text().slice(0,180))});
    await page.exposeFunction('nativeSend',({id,type,data})=>{
      const send = (event,value='') => page.evaluate(([i,t,v])=>window.meshRadio(i,t,v),[id,event,value]).catch(()=>{});
      if(type==='scan'){
        link?.destroy();
        link = net.connect(9181,'127.0.0.1',()=>send('open'));
        link.on('data',b=>{
          send('read',b.subarray(0,2).toString('base64'));
          send('read',b.subarray(2).toString('base64'));
        });
        link.on('error',e=>errors.push(e.message));
        link.on('close',()=>send('close'));
      } else if (type==='write') link.write(Buffer.from(data,'base64'));
      else if (type==='close') link.destroy();
    });
    await page.addInitScript(()=>Object.defineProperty(window,'webkit',{value:{messageHandlers:{mesh:{postMessage:x=>window.nativeSend(x)}}}}));
    await page.goto(pathToFileURL('apple/Generated/mesh.html').href);
    await page.waitForSelector('#nlinks.live');
    console.log('PASS WebKit signed handshake over segmented stream');
    await page.screenshot({path:'shots/apple.png'});
    const host='http://127.0.0.1:8181/api/';
    const snap=async()=> (await fetch(host+'snapshot')).json();
    const first=await snap();
    await page.locator('#convos b').filter({hasText:first.self.id.slice(0,4)}).first().click();
    const text='Apple bridge '+Date.now();
    await page.fill('#dmText',text);
    await page.click('#dmBtn');
    let found;
    for(let i=0;i<50&&!found;i++){
      await new Promise(r=>setTimeout(r,300));
      found=Object.entries((await snap()).dms).find(([,ms])=>ms.some(m=>m.text===text));
    }
    assert(found,'Host did not receive the Apple DM');
    const res=await fetch(host+'cmd',{method:'POST',headers:{'X-OM':'1','Content-Type':'application/json'},body:JSON.stringify({t:'dm',to:found[0],text:'Hello from Android protocol'})});
    assert(res.ok);
    await page.locator('#convo.on').getByText('Hello from Android protocol',{exact:true}).waitFor();
    await page.screenshot({path:'shots/apple-chat.png'});
    assert.deepEqual(errors,[]);
    console.log('PASS encrypted messages both directions');
  } finally {link?.destroy();await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
