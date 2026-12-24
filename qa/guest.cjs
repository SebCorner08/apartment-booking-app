'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright-core');
const base = 'http://127.0.0.1:3001';
const cdn = 'https://cdn.jsdelivr.net/npm/';
const assets = new Map();
for (const [pkg, url, names] of [
  ['flatpickr', cdn+'flatpickr/', ['dist/flatpickr.min.css','dist/themes/airbnb.css']],
  ['aos','https://unpkg.com/aos@next/', ['dist/aos.css','dist/aos.js']],
  ['swiper',cdn+'swiper@11/', ['swiper-bundle.min.js','swiper-bundle.min.css']]
]) {
  const root = path.dirname(require.resolve(pkg+'/package.json'));
  for (const file of names) assets.set(url+file, path.join(root,file));
}
assets.set(cdn+'flatpickr', require.resolve('flatpickr/dist/flatpickr.min.js'));
const now = new Date();
const date = (m,d) => new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()+m,d)).toISOString().slice(0,10);

async function run() {
  const browser = await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
  const forbidden = [];
  try {
    for (const [mode,width,start,end,total] of [
      ['weekly',390,date(1,1),date(1,8),'1162.50'],
      ['short_stay',1366,date(1,8),date(1,18),'1860.00'],
      ['monthly',375,date(2,1),date(3,1),'4650.00']
    ]) {
      const page = await browser.newPage({viewport:{width,height:844},timezoneId:'America/New_York',serviceWorkers:'block'});
      page.setDefaultTimeout(10000);
      const errors = [];
      page.on('pageerror', e=>errors.push(e.message));
      await page.route('**/*', route=>{
        const req=route.request(), url=new URL(req.url());
        if (url.origin===base) return route.continue();
        if (assets.has(url.href)) return route.fulfill({path:assets.get(url.href),headers:{'access-control-allow-origin':'*'}});
        if (['xhr','fetch'].includes(req.resourceType()) || /onrender|facebook|googleads|googletagmanager|stripe|doubleclick/.test(url.hostname)) forbidden.push(url.hostname);
        return route.abort();
      });
      try {
        console.log('Guest flow',mode,width,start,end);
        const loaded=page.waitForResponse(base+'/api/bookings');
        await page.goto(base+'/');
        assert.ok((await loaded).ok());
        await page.locator('#weekly-rental-btn').waitFor();
        assert.equal(await page.locator('#contact-info a:is([href^="tel:"],[href^="sms:"],[href^="https://wa.me/"])').count(),3);
        assert.equal(await page.locator('#ad-choice').isVisible(),false);
        await page.locator('[data-type="'+mode+'"]').click();
        await page.selectOption('#guests','2');
        if(mode==='monthly'){
          await page.selectOption('#monthly-duration','1');
          await page.fill('#monthly-start',start);
          await page.locator('#monthly-start').blur();
        } else {
          for(const [field,value] of [['checkin',start],['checkout',end]]){
            await page.locator('#'+field).evaluate((el,v)=>el._flatpickr.setDate(v,true,'Y-m-d'),value);
          }
        }
        const amount = '$'+total;
        assert.equal(await page.innerText('#price-display .total-row span:last-child'),amount);
        assert.ok(await page.isVisible('#price-display .total-row'));
        await page.click('#booking-form button[type=submit]');
        await page.locator('#confirm-modal.show').waitFor();
        assert.equal(await page.innerText('#confirm-total'),amount);
        assert.equal(await page.innerText('#confirm-checkout'),end);
        const box=await page.locator('#confirm-accept').boundingBox();
        assert.ok(box && box.x>=0 && box.x+box.width<=width+1);
        // Capture response before Chromium discards the prior document on redirect.
        let session;
        await page.route(base+'/api/create-checkout-session', async route=>{
          const response=await route.fetch({maxRedirects:0});
          session=await response.json();
          return route.fulfill({response});
        });
        const [receipt]=await Promise.all([
          page.waitForResponse(r=>r.url()===base+'/api/bookings' && r.request().method()==='POST'),
          page.click('#confirm-accept'),
        ]);
        const booking=await receipt.json();
        assert.match(session.id,/^mock_/);
        assert.equal(session.pricing.total,Number(total));

        assert.equal(booking.amount,Number(total));
        const status='Reservation #'+booking.bookingId+' confirmed. Arrival '+start+'. Departure '+end+'.';
        await page.getByText(status,{exact:true}).waitFor();
        await page.reload();
        await page.getByText(status,{exact:true}).waitFor();
        const ranges=await (await page.request.get(base+'/api/bookings')).json();
        assert.equal(ranges.filter(r=>r.from===start && r.to===end).length,1);
        console.log('PASS',mode,amount,'quote, modal, mock checkout, receipt, refresh and calendar');
        await page.goto(base+'/success.html');
        await page.getByText(/Missing payment reference/).waitFor();
        await page.goto(base+'/success.html?session_id=mock_missing');
        await page.getByText(/could not verify/).waitFor();
        assert.deepEqual(errors,[]);
        assert.deepEqual(forbidden,[]);
      } catch(e){
        console.error(e.message,mode,errors,forbidden,await page.locator('#booking-message,#message').allTextContents());
        throw e;
      } finally {await page.close();}
    }
    for (const [rental_type,checkIn,checkOut,expected] of [
      ['weekly',date(1,1),date(1,8),409],
      ['weekly',date(4,1),date(4,7),400],
      ['short_stay',date(4,1),date(4,7),400],
    ]) {
      const response=await fetch(base+'/api/create-checkout-session',{
        method:'POST',headers:{'Content-Type':'application/json', Origin:base},
        body:JSON.stringify({rental_type,checkIn,checkOut,guests:2}),
      });
      assert.equal(response.status,expected, rental_type+' '+checkIn+' to '+checkOut);
      assert.ok((await response.json()).error);
    }
    console.log('PASS overlap 409, incomplete week 400, and below-minimum short stay 400');
    console.log('PASS missing and invalid references, contact links and no external payment or marketing requests');
  } finally {await browser.close();}
}
run().catch(err=>{console.error(err);process.exitCode=1;});
