'use strict';
// One human-operated Stripe test checkout. Only synthetic SQLite data and the
// sandbox reference cross jobs, authenticated and encrypted for this run.
const fs = require('node:fs');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { setTimeout: delay } = require('node:timers/promises');
const base = 'http://127.0.0.1:3001';
const key = process.env.STRIPE_TEST_SECRET_KEY;
const dbFile = process.env.RESERVATIONS_DB_PATH;
const run = process.env.GITHUB_RUN_ID;
const mode = process.argv[2];
if (!/^\d+$/.test(run) || !/^(sk|rk)_test_[A-Za-z0-9]+$/.test(key || '') ||
    process.env.DOMAIN !== base || process.env.NODE_ENV !== 'test' ||
    process.env.MOCK_PAYMENTS !== 'false' || !dbFile?.startsWith('/tmp/')) {
  throw Error('Isolated sandbox configuration required');
}
const stripe = require('stripe')(key,{maxNetworkRetries:2,timeout:15000});
const publicKey = `
-----BEGIN PUBLIC KEY-----
MIIBojANBgkqhkiG9w0BAQEFAAOCAY8AMIIBigKCAYEAxUEpLecVIAYtfcq/h3u5
hw17CaIZtVDI2IXZ6DwRv7M4g1HLjx4vsOMNGeXb7+RFEAs+UzhrvLwsGyd41Ujy
spekx55q6A0nwgBvBEEGTdp7ZptnWewKs4qyzVf74G2xKjJNzkpFwe83gkkVTO0b
t+tuGOELeYez+VCl4ciYhzHu/X1177ZT68abpoNy4NhLvp6Uv3Kqx24rkFkLCNhq
xBstbtbLPG+SmDMGnm9xHG0z+2mtagTNDMb8tHl9hSSj3paK/4gJTIx3l00AbVGA
r+EN47mNnZ+056IcNmmWG3j5Wvzl0ScvXBdTCDEDsBZiZSaFBxILhNNIjR6Ss27T
8oVdZQGuQYxcMvAJOLsRPkabknc4CiFUScy7MQiu1E3fxOLHGQaCkFUF0xxXTHjs
yYYhzH0zuVAyxnGkv52cOJxaGpqOkbGWNo/Lgw88t280RsxONbFQJqdYjHoOJ92x
cfxNg+l1jCfFFMXAmTqu1PC02VWqdiuDbfqIpd+wEFLTAgMBAAE=
-----END PUBLIC KEY-----
`.trim();
const snapshotKey = crypto.hkdfSync('sha256',key,run,'temporary guest checkout snapshot v1',32);
function seal(data,k) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm',k,iv);
  const ciphertext = Buffer.concat([cipher.update(data),cipher.final()]);
  return Buffer.concat([iv,cipher.getAuthTag(),ciphertext]);
}
function openSnapshot() {
  const bytes = fs.readFileSync('sealed.bin');
  const decoder = crypto.createDecipheriv('aes-256-gcm',snapshotKey,bytes.subarray(0,12));
  decoder.setAuthTag(bytes.subarray(12,28));
  return JSON.parse(Buffer.concat([decoder.update(bytes.subarray(28)),decoder.final()]));
}
function dbRead(query, ...args) {
  const db = new DatabaseSync(dbFile,{readOnly:true});
  try { return db.prepare(query).all(...args); } finally { db.close(); }
}
function post(route,body) {
  return fetch(base+'/api/'+route,{method:'POST',redirect:'error',headers:{
    'Content-Type':'application/json',Origin:base
  },body:JSON.stringify(body)});
}
function validate(session, record) {
  assert.equal(session.livemode,false);
  assert.match(session.id,/^cs_test_/);
  assert.equal(session.id,record.id);
  assert.equal(session.amount_total,116250);
  assert.equal(session.currency,'usd');
  assert.equal(session.metadata.checkIn,record.checkIn);
  assert.equal(session.metadata.checkOut,record.checkOut);
  assert.equal(session.metadata.rental_type,'weekly');
  assert.equal(session.metadata.hold_id,record.hold);
  assert.equal(session.success_url,base+'/success.html?session_id={CHECKOUT_SESSION_ID}');
}
let stage='setup';
async function prepare(){
  const now = new Date();
  const date = day => new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()+1,day)).toISOString().slice(0,10);
  const checkIn=date(15),checkOut=date(22);
  stage='weekly checkout';
  const res=await post('create-checkout-session',{rental_type:'weekly',checkIn,checkOut,guests:2});
  assert.equal(res.status,200);
  const {id,url}=await res.json();
  assert.match(id,/^cs_test_/);
  const session=await stripe.checkout.sessions.retrieve(id);
  stage='verify sandbox session';
  const record={id,checkIn,checkOut,hold:session.metadata.hold_id};
  validate(session, record);
  assert.equal(session.status,'open');
  assert.equal(session.payment_status,'unpaid');
  assert.equal(url,session.url);
  assert.equal(new URL(url).origin,'https://checkout.stripe.com');
  assert.equal((await post('bookings',{sessionId:id})).status,400);
  assert.equal(dbRead('SELECT * FROM bookings').length,0);
  assert.equal(dbRead("SELECT id FROM booking_holds WHERE stripe_session_id=? AND status='active'",id)[0].id,record.hold);
  stage='snapshot';
  const db = new DatabaseSync(dbFile);
  const copy=dbFile+'.copy';
  try { db.prepare('VACUUM INTO ?').run(copy); } finally { db.close(); }
  record.snapshot=fs.readFileSync(copy).toString('base64');
  fs.unlinkSync(copy);
  fs.writeFileSync('sealed.bin',seal(JSON.stringify(record),snapshotKey),{mode:0o600,flag:'wx'});
  // A single-use public key keeps the sandbox URL out of logs and artifacts.
  const envelopeKey=crypto.randomBytes(32);
  const wrapped=crypto.publicEncrypt({key:publicKey,oaepHash:'sha256'},envelopeKey);
  console.log('PASS unpaid blocked, one active hold',checkIn,checkOut,'USD 1162.50 expires',new Date(session.expires_at*1000).toISOString());
  console.log('QA_ENVELOPE '+Buffer.concat([wrapped,seal(url,envelopeKey)]).toString('base64'));
}
async function confirm(){
  stage='restore verification';
  const r=openSnapshot();
  assert.equal(dbRead("SELECT id FROM booking_holds WHERE stripe_session_id=? AND status='active'",r.id)[0].id,r.hold);
  stage='waiting for test card';
  for(let i=0;i<185;i++){
    const s=await stripe.checkout.sessions.retrieve(r.id);
    validate(s,r);
    if(s.status==='complete' && s.payment_status==='paid') break;
    assert.equal(s.status,'open');
    assert.ok(i<184);
    await delay(10000);
  }
  console.log('PASS hosted test session paid USD 1162.50');
  stage='receipt in Chrome';
  const {chromium}=require('playwright-core');
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,
    env:{PATH:process.env.PATH,HOME:process.env.HOME,LANG:'C.UTF-8'}});
  try{
    const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'});
    await page.route('**/*',route=>new URL(route.request().url()).origin===base?route.continue():route.abort());
    const receiptURL=base+'/success.html?session_id='+encodeURIComponent(r.id);
    let bookingId;
    for(const attempt of [1,2]){
      const [response]=await Promise.all([
        page.waitForResponse(x=>x.url()===base+'/api/bookings' && x.request().method()==='POST'),
        attempt===1?page.goto(receiptURL):page.reload()
      ]);
      assert.equal(response.status(),201);
      const receipt=await response.json();
      assert.equal(receipt.amount,1162.50);
      assert.equal(receipt.currency,'USD');
      bookingId ??= receipt.bookingId;
      assert.equal(receipt.bookingId,bookingId);
      assert.equal(receipt.transactionId,'booking-'+bookingId);
      await page.getByText('Reservation #'+bookingId+' confirmed. Arrival '+r.checkIn+'. Departure '+r.checkOut+'.',{exact:true}).waitFor();
      console.log('PASS verified receipt on '+(attempt===1?'return':'refresh'));
    }
  }finally{await browser.close();}
  stage='calendar and replay verification';
  const rows=dbRead('SELECT * FROM bookings');
  assert.equal(rows.length,1);
  assert.equal(rows[0].bookingStatus,'confirmed');
  assert.equal(rows[0].stripePaymentId,r.id);
  assert.equal(rows[0].guests,2);
  assert.equal(dbRead('SELECT status FROM booking_holds WHERE id=?',r.hold)[0].status,'confirmed');
  assert.deepEqual(await (await fetch(base+'/api/bookings')).json(),[{from:r.checkIn,to:r.checkOut}]);
  assert.equal((await post('create-checkout-session',{checkIn:r.checkIn,checkOut:r.checkOut,guests:2,rental_type:'weekly'})).status,409);
  console.log('PASS exactly one confirmed booking, one calendar block, duplicate checkout blocked');
}
async function main(){
  if(mode==='prepare')return prepare();
  if(mode==='restore'){
    const r=openSnapshot();
    fs.writeFileSync(dbFile,Buffer.from(r.snapshot,'base64'),{mode:0o600,flag:'wx'});
    return;
  }
  if(mode==='confirm')return confirm();
  throw Error('Unknown phase');
}
main().catch(()=>{console.error('FAIL hosted checkout stage',stage);process.exitCode=1;});
