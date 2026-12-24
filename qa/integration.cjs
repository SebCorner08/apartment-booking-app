'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { setTimeout: delay } = require('node:timers/promises');
const { chromium, devices } = require('playwright-core');
const stripeKey = 'sk_test_fixtureOnly';
const stripe = require('stripe')(stripeKey);
const secret = 'whsec_' + randomUUID();
const base = 'http://127.0.0.1:3001';
const now = new Date();
const date = (month, day) => new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()+month,day)).toISOString().slice(0,10);
const compact = day => day.replaceAll('-','');
const tmp = fs.mkdtempSync('/tmp/qa88-');
const database = path.join(tmp,'isolated.db');
const read = (sql,...args) => {
  const db = new DatabaseSync(database,{readOnly:true});
  try { return db.prepare(sql).all(...args); } finally { db.close(); }
};
const endpoint = '/api/create-checkout-session';
const calendar = async () => (await fetch(base+'/api/bookings')).json();
const feedFor = (start,end) => [
  'BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//QA synthetic//EN',
  ...(start ? ['BEGIN:VEVENT','UID:test-feed@invalid','SUMMARY:External fixture',
    'DTSTART;VALUE=DATE:'+compact(start),'DTEND;VALUE=DATE:'+compact(end),'END:VEVENT'] : []),
  'END:VCALENDAR','',
].join('\r\n');
let feed = feedFor(date(3,1),date(3,8));
const upstream = http.createServer((req,res)=>{
  assert.equal(req.url,'/fixture.ics');
  res.writeHead(200,{'content-type':'text/calendar'}).end(feed);
});
async function post(route,body,status,headers={}) {
  const res=await fetch(base+route,{method:'POST',redirect:'error',
    headers:{Origin:base,'Content-Type':'application/json',...headers},
    body:typeof body==='string'?body:JSON.stringify(body)});
  assert.equal(res.status,status,route+' HTTP '+res.status+' expected '+status);
  return res;
}
function stay(month,day) {
  return {checkIn:date(month,day),checkOut:date(month,day+7),guests:2,rental_type:'weekly'};
}
async function seed(){
  const login=await post('/api/admin/login',{password:'test-only'},200);
  const Cookie=login.headers.get('set-cookie').split(';')[0];
  await post('/api/admin/tax-settings',{weekly_rate:900,monthly_rate:4000,nightly_rate:150,
    minimum_nights:7,cleaning_fee:100,mecklenburg_sales:8.25,mecklenburg_occupancy:8},200,{Cookie});
}
async function exercise(){
  const blocked = (day) => [{from:date(3,day),to:date(3,day+7)}];
  assert.deepEqual(await calendar(),blocked(1));
  await post(endpoint,stay(3,1),409);
  feed=feedFor(date(3,8),date(3,15));
  await post(endpoint,stay(3,8),409);
  assert.deepEqual(await calendar(),blocked(8));
  feed='BEGIN:VCALENDAR\r\nVERSION:2.0';
  await post(endpoint,stay(3,1),503);
  assert.equal(read('SELECT checkIn FROM external_blocks')[0].checkIn,date(3,8));
  feed=feedFor(date(3,8),date(3,15));
  const dates=stay(3,1);
  const {id}=await (await post(endpoint,dates,200)).json();
  assert.match(id,/^mock_/);
  const hold=()=>read('SELECT id,status FROM booking_holds WHERE stripe_session_id=?',id)[0];
  const session={object:'checkout.session',id,livemode:false,status:'complete',mode:'payment',
    payment_status:'paid',amount_total:116250,currency:'usd',metadata:{...dates,guests:'2',hold_id:hold().id}};
  const event={id:'evt_synthetic_88',object:'event',type:'checkout.session.completed',
    livemode:false,data:{object:session}};
  const payload=JSON.stringify(event);
  async function send(body,status,signed=body){
    const signature=stripe.webhooks.generateTestHeaderString({payload:signed,secret});
    await post('/api/stripe/webhook',body,status,{'Stripe-Signature':signature});
  }
  await send(payload+' ',400,payload);
  assert.equal(hold().status,'active');
  assert.equal(read('SELECT * FROM bookings').length,0);
  await send(payload,200);
  assert.equal(hold().status,'confirmed');
  await send(payload,200);
  const receipt=await (await post('/api/bookings',{sessionId:id},201)).json();
  assert.equal(receipt.amount,1162.5);
  assert.equal(read('SELECT id FROM bookings').length,1);
  assert.equal(read('SELECT id FROM bookings')[0].id,receipt.bookingId);
  console.log('PASS signed raw HTTP webhook, signature rejection, duplicate event and receipt replay');
  const exported=await fetch(base+'/api/calendar.ics');
  assert.match(exported.headers.get('content-type'),/^text\/calendar/);
  const text=await exported.text();
  assert.doesNotMatch(text,/test-feed@invalid|External fixture|mock_|whsec_/);
  const events=Object.values(require('node-ical').sync.parseICS(text)).filter(e=>e.type==='VEVENT');
  assert.equal(events.length,1);
  assert.equal(events[0].start.toISOString().slice(0,10),dates.checkIn);
  assert.equal(events[0].end.toISOString().slice(0,10),dates.checkOut);
  feed=feedFor();
  await post(endpoint,dates,409);
  assert.deepEqual(await calendar(),blocked(1));
  assert.equal(read('SELECT * FROM external_blocks').length,0);
  console.log('PASS inbound calendar add, replace, fail closed, recover, delete and outbound direct-only iCal dates');
}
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

async function touch(){
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
  try {
    for(const [device,day] of [['Pixel 7',1],['iPhone 13',8]]){
      const page=await browser.newPage({...devices[device],timezoneId:'America/New_York',
        locale:'en-US',serviceWorkers:'block'});
      page.setDefaultTimeout(12000);
      const errors=[], forbidden=[];
      page.on('pageerror',e=>errors.push(e.message));
      await page.route('**/*', route=>{
        const req=route.request(), url=new URL(req.url());
        if (url.origin===base) return route.continue();
        if (assets.has(url.href)) return route.fulfill({path:assets.get(url.href),headers:{'access-control-allow-origin':'*'}});
        if (['xhr','fetch'].includes(req.resourceType()) || /onrender|facebook|googleads|googletagmanager|stripe|doubleclick/.test(url.hostname)) forbidden.push(url.hostname);
        return route.abort();
      });

      console.log('Chromium touch emulation',device);
      await page.goto(base+'/');
      assert.ok(await page.evaluate(()=>navigator.maxTouchPoints>0));
      await page.locator('#weekly-rental-btn').tap();
      await page.selectOption('#guests','2');
      const details=stay(1,day);
      for(const [field,value] of [['checkin',details.checkIn],['checkout',details.checkOut]]){
        const input=page.locator('#'+field);
        await input.tap();
        const picker=page.locator('.flatpickr-calendar.open');
        await picker.waitFor();
        const label=new Date(value+'T12:00:00Z').toLocaleDateString('en-US',{
          month:'long',day:'numeric',year:'numeric',timeZone:'UTC'});
        const cell=picker.locator('.flatpickr-day:not(.prevMonthDay):not(.nextMonthDay)[aria-label="'+label+'"]');
        if(!await cell.count()) await picker.locator('.flatpickr-next-month').tap();
        await cell.tap();
        assert.equal(await input.inputValue(),value);
      }
      assert.equal(await page.innerText('#price-display .total-row span:last-child'),'$1162.50');
      await page.locator('#booking-form button[type=submit]').tap();
      await page.locator('#confirm-modal.show').waitFor();
      assert.equal(await page.innerText('#confirm-checkout'),details.checkOut);
      assert.equal(await page.innerText('#confirm-total'),'$1162.50');
      const pay=page.locator('#confirm-accept');
      await pay.scrollIntoViewIfNeeded();
      const bounds=await pay.boundingBox(), viewport=page.viewportSize();
      assert.ok(bounds.x>=0 && bounds.y>=0 && bounds.x+bounds.width<=viewport.width+1 &&
         bounds.y+bounds.height<=viewport.height+1);
      const [response]=await Promise.all([
        page.waitForResponse(r=>r.url()===base+'/api/bookings' && r.request().method()==='POST'),pay.tap()
      ]);
      assert.equal(response.status(),201);
      const receipt=await response.json();
      assert.equal(receipt.amount,1162.5);
      const message='Reservation #'+receipt.bookingId+' confirmed. Arrival '+details.checkIn+'. Departure '+details.checkOut+'.';
      await page.getByText(message,{exact:true}).waitFor();
      await page.reload();
      await page.getByText(message,{exact:true}).waitFor();
      assert.deepEqual(errors,[]);
      assert.deepEqual(forbidden,[]);
      console.log('PASS touch date selection, quote, reachable pay action, mock receipt and refresh',device);
      await page.close();
    }
  } finally {await browser.close();}
}
async function run(){
  let app;
  try {
    upstream.listen(0,'127.0.0.1');
    await once(upstream,'listening');
    const env={PATH:process.env.PATH,HOME:tmp,TZ:'UTC',NODE_ENV:'test',MOCK_PAYMENTS:'true',
      DOMAIN:base,ALLOWED_ORIGINS:base,PORT:'3001',ADMIN_PASSWORD:'test-only',
      JWT_SECRET:randomUUID(),RESERVATIONS_DB_PATH:database,
      AIRBNB_ICAL_URL:'http://127.0.0.1:'+upstream.address().port+'/fixture.ics',
      STRIPE_SECRET_KEY:stripeKey,STRIPE_WEBHOOK_SECRET:secret};
    // This server uses a local-only Stripe SDK fixture for signature validation
    // alongside mock checkout. Never load credentials from the parent process.
    const launch = `
      const http = require('node:http');
      const listen = http.Server.prototype.listen;
      http.Server.prototype.listen = function(port,ready) {
        if (String(port)!=='3001' || process.env.NODE_ENV!=='test' ||
            process.env.MOCK_PAYMENTS!=='true' || process.env.STRIPE_SECRET_KEY!=='sk_test_fixtureOnly')
          throw Error('Invalid isolated webhook fixture');
        return listen.call(this,3001,'127.0.0.1',ready);
      };
      require('./candidate/server/index.js');
    `;
    app=spawn(process.execPath,['-e',launch],{env,stdio:['ignore','ignore','inherit']});
    for(let i=0;i<80;i++){
      assert.equal(app.exitCode,null);
      if(await fetch(base+'/health').then(r=>r.ok).catch(()=>false))break;
      await delay(150);
    }
    assert.ok(fs.existsSync(database));
    await seed();
    await exercise();
    await touch();
  } finally {
    if(app && app.exitCode===null && app.signalCode===null){
      const exit=once(app,'exit');app.kill();await exit;
    }
    upstream.close();
    upstream.closeAllConnections();
    fs.rmSync(tmp,{recursive:true,force:true});
  }
}
run().catch(err=>{console.error(err);process.exitCode=1;});
