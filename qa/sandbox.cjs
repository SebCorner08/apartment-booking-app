'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
const base='http://127.0.0.1:3001';
const key=process.env.STRIPE_TEST_SECRET_KEY;
if(!/^(sk|rk)_test_[a-zA-Z0-9]+$/.test(key||'') || process.env.MOCK_PAYMENTS!=='false' || process.env.DOMAIN!==base) throw Error('Invalid sandbox environment');
const stripe=require(path.resolve('candidate/node_modules/stripe'))(key,{maxNetworkRetries:1});
const now=new Date();
const date=(m,d)=>new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()+m,d)).toISOString().slice(0,10);
let stage='bootstrap';
async function post(route,body){
  return fetch(base+'/api/'+route,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json',Origin:base},body:JSON.stringify(body)});
}
async function run(){
  let failed=false;
  for(const [mode,start,end,cents] of [
    ['weekly',date(1,1),date(1,8),116250],
    ['short_stay',date(1,8),date(1,18),186000],
    ['monthly',date(2,1),date(3,1),465000]
  ]){
    let session;
    try {
      stage=mode+' app create';
      const response=await post('create-checkout-session',{rental_type:mode,checkIn:start,checkOut:end,guests:2,months:1});
      console.log(stage,response.status);
      assert.equal(response.status,200);
      const result=await response.json();
      assert.match(result.id,/^cs_test_/);
      stage=mode+' Stripe retrieve';
      session=await stripe.checkout.sessions.retrieve(result.id);
      assert.equal(session.livemode,false);
      assert.equal(session.status,'open');
      assert.equal(session.payment_status,'unpaid');
      assert.equal(session.currency,'usd');
      assert.equal(session.amount_total,cents);
      assert.equal(session.metadata.checkIn,start);
      assert.equal(session.metadata.checkOut,end);
      assert.equal(session.metadata.rental_type,mode);
      assert.ok(session.metadata.hold_id);
      assert.equal(session.url,result.url);
      assert.equal(new URL(session.url).origin,'https://checkout.stripe.com');
      assert.equal(session.success_url,base+'/success.html?session_id={CHECKOUT_SESSION_ID}');
      assert.equal(session.cancel_url,base+'/cancel.html');
      console.log('PASS',mode,'test Checkout amount USD',cents/100,'dates, hold and return URLs');
      stage=mode+' unpaid verification';
      const unpaid=await post('bookings',{sessionId:session.id});
      assert.equal(unpaid.status,400);
      console.log('PASS unpaid return blocked',mode);
    } catch(err){fail(err);failed=true;}
    finally{
      if(session && session.livemode===false && session.status==='open'){
        stage=mode+' expire';
        const expired=await stripe.checkout.sessions.expire(session.id);
        assert.equal(expired.status,'expired');
        // This loopback app cannot receive remote webhooks. Deliver a local
        // SDK-signed expiry after confirming the actual test session expired.
        stage=mode+' active hold';
        assert.deepEqual(await (await fetch(base+'/api/bookings')).json(),[{from:start,to:end}]);
        stage=mode+' signed expiry replay';
        const payload=JSON.stringify({id:'evt_local_'+mode,object:'event',livemode:false,
          type:'checkout.session.expired',data:{object:{id:expired.id,object:'checkout.session',
            livemode:false,status:expired.status,payment_status:expired.payment_status,
            metadata:{hold_id:expired.metadata.hold_id}}}});
        const signature=stripe.webhooks.generateTestHeaderString({payload,secret:process.env.STRIPE_WEBHOOK_SECRET});
        for(let delivery=0;delivery<2;delivery++){
          const result=await fetch(base+'/api/stripe/webhook',{method:'POST',redirect:'error',
            headers:{'Content-Type':'application/json','Stripe-Signature':signature},body:payload});
          assert.equal(result.status,200);
        }
        assert.deepEqual(await (await fetch(base+'/api/bookings')).json(),[]);
        console.log('PASS expired, active hold released after signed local webhook and replay',mode);
      }
    }
  }
  stage='calendar';
  assert.deepEqual(await (await fetch(base+'/api/bookings')).json(),[]);
  console.log('PASS no unpaid reservations');
  stage='sandbox card approval';
  const data={amount:116250,currency:'usd',payment_method_types:['card'],confirm:true,description:'Isolated QA test only - no reservation'};
  const intent=await stripe.paymentIntents.create({...data,payment_method:'pm_card_visa'});
  assert.equal(intent.livemode,false);
  assert.equal(intent.status,'succeeded');
  assert.equal(intent.amount_received,116250);
  console.log('PASS separate test PaymentIntent approved USD 1162.50');
  stage='sandbox card decline';
  try{
    await stripe.paymentIntents.create({...data,payment_method:'pm_card_chargeDeclined'});
    throw Error('Unexpected approval');
  }catch(err){
    if(err.code!=='card_declined')throw err;
    console.log('PASS separate test PaymentIntent declined');
  }
  if(failed)process.exitCode=1;
}
function fail(e){
  const allowed=['invalid_api_key','api_key_expired','permission_denied','card_declined','resource_missing','ERR_ASSERTION','StripeAuthenticationError','StripePermissionError','StripeInvalidRequestError','StripeConnectionError'];
  console.error('FAIL',stage,allowed.includes(e.code)?e.code:allowed.includes(e.type)?e.type:'unexpected response',Number(e.statusCode)||'');
}
run().catch(e=>{fail(e);process.exitCode=1;});
