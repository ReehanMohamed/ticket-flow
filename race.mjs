import assert from 'node:assert/strict'
import {setTimeout as sleep} from 'node:timers/promises'
const base='http://nginx/api/v1/'
const instances=['app-1','app-2','app-3']
const instance=r=>r.headers.get('x-instance-id')
const distribution=responses=>[...new Set(responses.map(instance))].sort()
const get=path=>fetch(base+path,{signal:AbortSignal.timeout(5000)})
const post=(path,data,headers={})=>fetch(base+path,{
  method:'POST',headers:{'Content-Type':'application/json','X-TicketFlow':'ticketflow',...headers},
  body:JSON.stringify(data),signal:AbortSignal.timeout(55000)
})
const read=(path,headers)=>fetch(base+path,{headers})
const tokenHeaders=t=>({Authorization:'Bearer '+t})
const download=(id,headers)=>read('payments/'+id+'/ticket',headers)
const qr=(id,headers)=>read('payments/'+id+'/qr',headers)
function privateResponse(r,status){
  assert.equal(r.status,status)
  assert.match(r.headers.get('cache-control'),/private, no-store/)
}
async function eventually(label,check){
  for(let i=0;i<120;i++){
    const result=await check()
    if(result) return result
    await sleep(1000)
  }
  throw Error('Timeout waiting for '+label)
}
async function pdf(id,headers){
  return eventually('ticket '+id,async()=>{
    const r=await download(id,headers)
    if(r.status===202) return false
    assert.equal(r.status,200)
    assert.match(r.headers.get('content-type'),/^application\/pdf/)
    privateResponse(r,200)
    const png=await qr(id,headers)
    privateResponse(png,200)
    assert.match(png.headers.get('content-type'),/^image\/png/)
    const bytes=Buffer.from(await png.arrayBuffer())
    assert.equal(bytes.subarray(0,8).toString('hex'),'89504e470d0a1a0a')
    assert.equal(bytes.subarray(-8,-4).toString(),'IEND')
    assert.match(r.headers.get('content-disposition'),/^attachment;.*TicketFlow-.*\.pdf/)
    const file=Buffer.from(await r.arrayBuffer())
    assert.equal(file.subarray(0,5).toString(),'%PDF-')
    assert.ok(file.length>1000 && file.subarray(-20).includes('%%EOF'))
    return file
  })
}
// RabbitMQ management is enabled only inside the isolated network.
async function broker(path,body){
  const auth=Buffer.from(process.env.RABBITMQ_DEFAULT_USER+':'+process.env.RABBITMQ_DEFAULT_PASS).toString('base64')
  const r=await fetch('http://rabbitmq:15672/api/'+path,{
    method:'POST',headers:{Authorization:'Basic '+auth,'Content-Type':'application/json'},
    body:JSON.stringify(body)
  })
  assert.equal(r.status,200)
  return r.json()
}
async function publish(id){
  const result=await broker('exchanges/%2F/amq.default/publish',{
    properties:{delivery_mode:2},routing_key:'tf.ticket',payload:String(id),payload_encoding:'string'
  })
  assert.equal(result.routed,true)
}
async function mailbox(path){
  const r=await fetch('http://mailpit:8025/api/v1/'+path)
  assert.equal(r.status,200)
  return r
}
const pay=(bookingId,key,headers={},extra={})=>post('payments',{bookingId,...extra},
  {...headers,...(key===undefined?{}:{'Idempotency-Key':key})})
async function mine(path,headers){
  const result=await read(path+'/me',headers)
  assert.equal(result.status,200)
  return result.json()
}
const invalidate=headers=>fetch(base+'admin/cache/events',{
  method:'DELETE',headers:{'X-TicketFlow':'ticketflow',...headers}
})
async function catalog(expected){
  const r=await get('events')
  assert.equal(r.status,200)
  assert.equal(r.headers.get('x-cache'),expected)
  return r.json()
}
function retry(response){
  assert.equal(response.status,429)
  const seconds=Number(response.headers.get('retry-after'))
  assert.ok(Number.isInteger(seconds) && seconds>0 && seconds<=60)
  return seconds
}
async function analyticsRace(){
  const path='admin/analytics'
  const user={email:'analytics@example.invalid',password:crypto.randomUUID()}
  assert.equal((await get(path)).status,401)
  assert.equal((await post('auth/register',user)).status,201)
  const session=await post('auth/login?mode=session',user)
  assert.equal(session.status,200)
  const cookie={Cookie:session.headers.get('set-cookie').split(';')[0]}
  const login=await post('auth/login?mode=jwt',user)
  assert.equal(login.status,200)
  const jwt=tokenHeaders((await login.json()).accessToken)
  assert.match(cookie.Cookie,/^TFSESSION=/)
  for(const headers of [cookie,jwt]){
    const responses=[]
    for(let i=0;i<6;i++){
      const r=await read('auth/me',headers)
      assert.equal(r.status,200)
      assert.equal((await r.json()).email,user.email)
      responses.push(r)
    }
    assert.deepEqual(distribution(responses),instances)
  }
  console.log('PASS shared session and JWT on all three instances')
  for(const auth of [cookie,jwt]) assert.equal((await read(path,auth)).status,403)
  console.log('READY for Kafka pause')
  await eventually('admin promotion',async()=> (await read(path,cookie)).status===200)
  async function dashboard(auth=jwt){
    const r=await read(path,auth)
    assert.equal(r.status,200)
    return r.json()
  }
  assert.equal((await dashboard()).bookings,0)
  const [a,b]=await (await get('events')).json()
  let revenue=0
  for(const [event,seatLabel] of [[a,'A1'],[b,'A1'],[b,'A2']]){
    const booking=await post('bookings',{eventId:event.id,seatLabel},cookie)
    assert.equal(booking.status,201)
    const bookingId=(await booking.json()).id
    const key=crypto.randomUUID()
    const payment=await pay(bookingId,key,jwt)
    assert.equal(payment.status,201)
    const receipt=await payment.json()
    assert.equal(receipt.amountLkr,event.priceLkr)
    revenue+=receipt.amountLkr
    assert.equal((await pay(bookingId,key,cookie)).status,200)
    await pdf(receipt.id,jwt)
  }
  const pending=await dashboard()
  assert.equal(pending.pending,9)
  assert.equal(pending.revenueLkr,0)
  console.log('PASS Kafka offline, 3 bookings, 3 payments, 3 RabbitMQ PDFs and 9 pending events')
  console.log('READY for Kafka recovery')
  const stats=await eventually('nine consumed facts',async()=>{
    const data=await dashboard()
    return data.pending===0 && data
  })
  assert.deepEqual([stats.bookings,stats.payments,stats.tickets,stats.revenueLkr],[3,3,3,revenue])
  assert.deepEqual(stats.events.map(e=>[e.eventId,e.bookings,e.payments,e.tickets,e.revenueLkr]),
    [[b.id,2,2,2,b.priceLkr*2],[a.id,1,1,1,a.priceLkr]])
  assert.ok(Date.parse(stats.updatedAt)>0)
  console.log('PASS analytics 401/403/200, session and JWT, popularity and revenue LKR '+revenue)
  await eventually('app2 shutdown',async()=>{
    const responses=[]
    for(let i=0;i<6;i++){
      const r=await read(path,cookie)
      assert.equal(r.status,200)
      assert.equal((await r.json()).revenueLkr,revenue)
      responses.push(r)
    }
    return distribution(responses).join(',')==='app-1,app-3'
  })
  console.log('PASS failover with shared session on app-1 and app-3')
}

let initial
for(let i=0;i<150;i++){
  try {
    const r=await get('auth/me')
    if(r.status===401) break
  } catch {}
  await sleep(1500)
}
const page=await fetch(new URL('/',base))
assert.equal(page.headers.get('cache-control'),'no-cache')
assert.equal(page.status,200)
const html=await page.text()
assert.match(html,/id="root"/)
const asset=html.match(/src="(\/assets\/[^"]+\.js)"/)
assert.ok(asset)
const bundle=await fetch(new URL(asset[1],base))
assert.equal(bundle.status,200)
assert.match(bundle.headers.get('content-type'),/javascript/)
assert.ok((await bundle.text()).length>0)
const immutable='public, max-age=31536000, immutable'
assert.equal(bundle.headers.get('cache-control'),immutable)
const css=html.match(/href="(\/assets\/[^"]+\.css)"/)
assert.ok(css)
const styles=await fetch(new URL(css[1],base))
assert.equal(styles.status,200)
assert.equal(styles.headers.get('cache-control'),immutable)
privateResponse(await get('events'),200)
for(const name of ['cricket','technology']){
  const source=await (await import('node:fs/promises')).readFile('/'+name+'.svg')
  const hash=Buffer.from(await crypto.subtle.digest('SHA-256',source)).toString('hex')
  const poster=await fetch(new URL('/posters/'+name+'-'+hash+'.svg',base))
  assert.equal(poster.status,200)
  assert.equal(poster.headers.get('cache-control'),immutable)
  assert.ok(Buffer.from(await poster.arrayBuffer()).equals(source))
  const missing=await fetch(new URL('/posters/'+name+'-'+'0'.repeat(64)+'.svg',base))
  assert.equal(missing.status,404)
  assert.doesNotMatch(missing.headers.get('cache-control'),/immutable/)
}
console.log('PASS HTML, API, CSS, JS and SHA-256 poster cache policies including 404')
console.log('PASS NGINX serves the React shell and JS bundle')
// Warm every replica's lazy Redis connection before exercising the fixed-window limits.
const ready=new Set()
await eventually('Redis-backed catalog',async()=>{
  const r=await get('events').catch(error=>{
    if(error.name==='TimeoutError') return null
    throw error
  })
  if(!r) return false
  if(r.status===200 && ['MISS','HIT'].includes(r.headers.get('x-cache'))) ready.add(instance(r))
  return instances.every(id=>ready.has(id))
})
if(process.argv[2]==='analytics'){
  await analyticsRace()
  process.exit(0)
}
await sleep(3200) // Expire the readiness probe's entry in the isolated cache.
initial=await catalog('MISS')
assert.deepEqual(await catalog('HIT'),initial)
await sleep(3200)
assert.deepEqual(await catalog('MISS'),initial)
console.log('PASS MISS, HIT and 3-second expiration')
assert.ok(initial?.length>=2,'API did not return the seeded events')
const [{id,available},second]=initial
const u={email:'first@example.invalid',password:crypto.randomUUID()}
assert.equal((await invalidate()).status,401)
assert.equal((await get('admin/stats')).status,401)
const v={email:'second@example.invalid',password:crypto.randomUUID()}
assert.equal((await post('bookings',{eventId:id,seatLabel:'A1'})).status,401)
assert.equal((await get('bookings/me')).status,401)
assert.equal((await fetch(base+'auth/logout',{method:'POST'})).status,403)
for(const account of [u,v]){
  const r=await post('auth/register',{...account,role:'ADMIN'})
  assert.equal(r.status,201)
  assert.equal((await r.json()).role,'CUSTOMER')
}
assert.equal((await post('auth/register',u)).status,409)
// Complete the login window before testing other endpoints on slow Docker hosts.
const [wrong,session,signed,login]=await Promise.all([
  post('auth/login',{...u,password:v.password}),
  post('auth/login?mode=session',u),
  post('auth/login?mode=jwt',v),
  post('auth/login?mode=jwt',u)
])
assert.equal(wrong.status,401)
assert.equal(session.status,200)
assert.ok(/HttpOnly/i.test(session.headers.get('set-cookie')))
assert.ok(/SameSite=Strict/i.test(session.headers.get('set-cookie')))
const cookie={Cookie:session.headers.get('set-cookie').split(';')[0]}
assert.equal(signed.status,200)
assert.equal(login.status,200)
const admin=tokenHeaders((await login.json()).accessToken)
// Four earlier login attempts from this client. Exactly one slot remains.
const logins=await Promise.all(['session','jwt','session','jwt'].map((mode,i)=>
  post('auth/login?mode='+mode,v,{'X-Forwarded-For':'192.0.2.'+(i+1),'X-Real-IP':'192.0.2.'+(i+1)})))
assert.deepEqual(distribution(logins),instances)
assert.equal(logins.filter(r=>r.status===200).length,1)
for(const r of logins) if(r.status!==200) retry(r)
console.log('PASS shared login IP limit, concurrent modes and Retry-After')
assert.equal((await read('auth/me',cookie)).status,200)
assert.equal((await read('admin/stats',cookie)).status,403)
assert.equal((await invalidate(cookie)).status,403)

const granted=logins.find(r=>r.status===200)
const secondLogin=await granted.json()
const customer=secondLogin.mode==='jwt'?tokenHeaders(secondLogin.accessToken):
  {Cookie:granted.headers.get('set-cookie').split(';')[0]}

const initialTokens=await signed.json()
const claims=JSON.parse(Buffer.from(initialTokens.accessToken.split('.')[1],'base64url'))
assert.equal(claims.exp-claims.iat,300)
assert.equal((await read('auth/me',tokenHeaders(initialTokens.accessToken))).status,200)
const rotate=t=>post('auth/refresh',{refreshToken:t})
const rotated=await rotate(initialTokens.refreshToken)
assert.equal(rotated.status,200)
const tokens=await rotated.json()
assert.equal((await rotate(initialTokens.refreshToken)).status,401)
const bearer=tokenHeaders(tokens.accessToken)
assert.equal((await read('auth/me',bearer)).status,200)
assert.equal((await read('admin/stats',bearer)).status,403)
assert.equal((await invalidate(bearer)).status,403)
assert.equal((await read('auth/me',tokenHeaders('invalid'))).status,401)
console.log('PASS registration, login, 401/403, refresh rotation')
const book=(eventId,seatLabel,headers=cookie)=>post('bookings',{eventId,seatLabel},headers)
const path='events/'+id+'/seats'
const first=await get(path)
assert.equal(first.status,200)
assert.equal(available,12)
assert.ok((await first.json()).some(s=>s.label==='A1' && s.available))
assert.equal((await book(id,' ')).status,400)
assert.equal((await book(id+0.7,'A2')).status,400)
assert.equal((await book(0,'A1')).status,400)
assert.equal((await book(id,'A99')).status,404)
assert.equal((await get('events/999999/seats')).status,404)
console.log('PASS 200, 400, 404')
// Start a fresh test TTL just before racing for the seat.
await sleep(3200)
assert.deepEqual(await catalog('MISS'),initial)
const attempts=await Promise.all([book(id,'A1'),book(id,'A1',bearer)])
const codes=attempts.map(r=>r.status).sort()
assert.deepEqual(codes,[201,409])
const winner=await attempts.find(r=>r.status===201).json()
assert.ok(winner.id>0)
assert.equal(winner.seatLabel,'A1')
assert.equal(winner.eventId,id)
assert.equal((await book(id,' a1 ')).status,409)
const after=await (await get(path)).json()
assert.equal(after.find(s=>s.label==='A1').available,false)
const rows=await catalog('HIT')
assert.equal(rows.find(r=>r.id===id).available,11)
assert.equal(rows.find(r=>r.id===second.id).available,12)
console.log('PASS two concurrent A1 requests returned 201 and 409. Availability 12 -> 11.')

for(const [index,headers] of [cookie,bearer].entries()){
  const r=await read('bookings/me',headers)
  assert.equal(r.status,200)
  assert.deepEqual(await r.json(),attempts[index].status===201?[winner]:[])
}
// Four invalid requests, one race and one duplicate already used six slots.
const burst=await Promise.all(Array.from({length:10},()=>book(id,'A1')))
assert.deepEqual(distribution(burst),instances)
assert.equal(burst.filter(r=>r.status===409).length,4)
const blocked=burst.filter(r=>r.status===429)
assert.equal(blocked.length,6)
const remaining=Math.min(...blocked.map(retry))
await sleep(1200)
assert.ok(retry(await book(id,'A1'))<remaining)
assert.equal((await book(id,'A1',bearer)).status,409)
console.log('PASS concurrent booking limit, decreasing Retry-After and account isolation')

const firstWon=attempts[0].status===201
const [owner,other]=firstWon?[cookie,bearer]:[bearer,cookie]
const key=crypto.randomUUID()
assert.equal(winner.status,'PENDING')
assert.equal(winner.priceLkr,initial[0].priceLkr)
assert.equal((await pay(winner.id,key)).status,401)
assert.equal((await get('payments/me')).status,401)
assert.equal((await pay(winner.id,key,other)).status,404)
for(const bad of [undefined,'bad-key','1-2-3-4-5']){
  assert.equal((await pay(winner.id,bad,owner)).status,400)
}
for(const extra of [{amountLkr:1},{amount:-1},{priceLkr:0},{accountId:1},{bookingId:1.7},{bookingId:'1'}]){
  assert.equal((await pay(winner.id,key,owner,extra)).status,400)
}
assert.deepEqual(await mine('payments',owner),[])
const responses=await Promise.all(Array.from({length:10},()=>pay(winner.id,key,owner)))
assert.equal(responses.filter(r=>r.status===201).length,1)
assert.equal(responses.filter(r=>r.status===200).length,9)
const receipts=await Promise.all(responses.map(r=>{
  assert.equal(r.headers.get('Idempotency-Replayed'),String(r.status===200))
  return r.json()
}))
const original=receipts[0]
for(const receipt of receipts) assert.deepEqual(receipt,original)
assert.ok(original.id>0 && Date.parse(original.paidAt)>0)
assert.equal(original.bookingId,winner.id)
assert.equal(original.amountLkr,winner.priceLkr)
assert.equal((await pay(winner.id,crypto.randomUUID(),owner)).status,409)
assert.deepEqual(await mine('payments',owner),[original])
assert.deepEqual(await mine('payments',other),[])
assert.equal((await mine('bookings',owner))[0].status,'CONFIRMED')
assert.equal((await download(original.id)).status,401)
assert.equal((await download(original.id,other)).status,404)
privateResponse(await qr(original.id),401)
privateResponse(await qr(original.id,other),404)
privateResponse(await qr(999999,owner),404)
assert.equal((await download(999999,owner)).status,404)
console.log('PASS payment race 1 x 201, 9 x 200, identical receipts and replay headers')
console.log('PASS 400 invalid keys/amounts, 401/404 ownership, 409 paid booking and isolated history')
assert.equal((await post('auth/logout',{},cookie)).status,204)
assert.equal((await read('auth/me',cookie)).status,401)
assert.equal((await post('auth/logout',{refreshToken:tokens.refreshToken},bearer)).status,204)
assert.equal((await rotate(tokens.refreshToken)).status,401)
console.log('PASS owner isolation, session logout and refresh revocation')

// The host promotes the isolated first test account after checking the database.
console.log('READY for promotion')
let stats
for(let i=0;i<90;i++){
  stats=await read('admin/stats',admin)
  if(stats.status===200) break
  assert.equal(stats.status,403)
  await sleep(1000)
}
assert.equal(stats.status,200)
assert.deepEqual(await stats.json(),{bookings:1})
await get('events')
assert.equal((await invalidate(admin)).status,204)
await catalog('MISS')
await catalog('HIT')
console.log('PASS admin stats and cache invalidation, customer and anonymous denial')

const originalOwner=firstWon?admin:customer
const firstFile=await pdf(original.id,originalOwner)
await eventually('first email',async()=> (await (await mailbox('messages')).json()).total===1)
console.log('PASS ticket ownership, PDF and first Mailpit delivery')
async function reserve(label){
  const response=await book(id,label,customer)
  assert.equal(response.status,201)
  return response.json()
}
const snapshot=await reserve('A3')
const another=await reserve('A4')
const retryBooking=await reserve('A5')
assert.equal(snapshot.priceLkr,initial[0].priceLkr)
console.log('READY for snapshot change')
let legacy
for(let i=0;i<90;i++){
  legacy=(await mine('bookings',customer)).find(b=>b.priceLkr===null)
  if(legacy) break
  await sleep(1000)
}
assert.equal(legacy?.status,'CONFIRMED')
assert.equal((await pay(legacy.id,crypto.randomUUID(),customer)).status,409)
assert.equal((await invalidate(admin)).status,204)
const changed=await catalog('MISS')
assert.equal(changed[0].priceLkr,snapshot.priceLkr+100)
const different=await Promise.all([crypto.randomUUID(),crypto.randomUUID()].map(k=>pay(snapshot.id,k,customer)))
assert.deepEqual(different.map(r=>r.status).sort(),[201,409])
const saved=await different.find(r=>r.status===201).json()
assert.equal(saved.amountLkr,snapshot.priceLkr)
console.log('PASS legacy confirmed with no charge, price snapshot and different-key race 201/409')

const shared=crypto.randomUUID()
const competing=await Promise.all([another,retryBooking].map(b=>pay(b.id,shared,customer)))
assert.deepEqual(competing.map(r=>r.status).sort(),[201,409])
const unpaid=competing[0].status===409?another:retryBooking
assert.equal((await pay(unpaid.id,shared,customer)).status,409)
// Discard the response without reading the receipt. A retry must recover it.
const recoverKey=firstWon?key:crypto.randomUUID()
const lost=await pay(unpaid.id,recoverKey,customer)
assert.equal(lost.status,201)
await lost.body.cancel()
const recovered=await pay(unpaid.id,recoverKey,customer)
assert.equal(recovered.status,200)
assert.equal(recovered.headers.get('Idempotency-Replayed'),'true')
const recoveredReceipt=await recovered.json()
assert.equal(recoveredReceipt.bookingId,unpaid.id)
assert.deepEqual((await mine('payments',customer)).filter(p=>p.bookingId===unpaid.id),[recoveredReceipt])
assert.equal((await mine('payments',admin)).length,firstWon?1:0)
assert.equal((await mine('payments',customer)).length,firstWon?3:4)
console.log('PASS same key with different bookings 201/409, lost response recovery and history isolation')
assert.equal((await download(saved.id,customer)).status,202)
privateResponse(await qr(saved.id,customer),202)
console.log('PASS private QR and PDF, PNG signature, pending, unauthenticated and wrong owner')
console.log('READY for broker recovery')
const files=[firstFile]
for(const p of await mine('payments',customer)){
  if(p.id!==original.id) files.push(await pdf(p.id,customer))
}
assert.equal(files.length,4)
await eventually('four emails',async()=> (await (await mailbox('messages')).json()).total===4)
console.log('PASS broker outage 202, recovery and four PDFs')
// The poison message follows two duplicates on the same single-consumer queue.
await publish(original.id)
await publish(original.id)
const poison='9223372036854775807'
const started=Date.now()
await publish(poison)
const dead=await eventually('dead letter',async()=>{
  const messages=await broker('queues/%2F/tf.ticket.dead/get',{
    count:1,ackmode:'ack_requeue_false',encoding:'auto',truncate:100
  })
  return messages[0]
})
assert.equal(dead.payload,poison)
assert.equal(dead.properties.headers['x-first-death-reason'],'rejected')
assert.ok(Date.now()-started>=3000)
assert.ok((await pdf(original.id,originalOwner)).equals(firstFile))
const inbox=await (await mailbox('messages')).json()
assert.equal(inbox.total,4)
for(const summary of inbox.messages){
  const path='message/'+summary.ID
  const mail=await (await mailbox(path)).json()
  assert.equal(mail.Attachments.length,1)
  const attachment=mail.Attachments[0]
  assert.match(attachment.FileName,/^TicketFlow-.*\.pdf$/)
  const file=Buffer.from(await (await mailbox(path+'/part/'+attachment.PartID)).arrayBuffer())
  const match=files.findIndex(f=>f.equals(file))
  assert.ok(match>=0,'Mailpit attachment differs from the downloaded ticket')
  assert.equal(mail.To[0].Address,firstWon && file.equals(firstFile)?u.email:v.email)
  files.splice(match,1)
}
assert.equal(files.length,0)
console.log('PASS duplicate deliveries, dead-letter rejection and four matching Mailpit PDF attachments')
console.log('READY for Redis outage')
let fallback
for(let i=0;i<60;i++){
  fallback=await get('events')
  if(fallback.headers.get('x-cache')==='BYPASS') break
  await sleep(1000)
}
assert.equal(fallback.status,200)
assert.equal(fallback.headers.get('x-cache'),'BYPASS')
assert.deepEqual(await fallback.json(),changed)
// Redis-backed sessions need Redis. The signed customer access token survives refresh revocation.
const offline=await pay(unpaid.id,recoverKey,bearer)
assert.equal(offline.status,200)
assert.deepEqual(await offline.json(),recoveredReceipt)
console.log('PASS durable receipt replay with Redis stopped')
assert.equal((await post('auth/login',u)).status,503)
assert.equal((await book(id,'A2',admin)).status,503)
assert.equal((await book(id,'A2',{})).status,401)
assert.equal((await invalidate(admin)).status,503)
console.log('PASS outage BYPASS, login and booking 503, authentication before limit')
