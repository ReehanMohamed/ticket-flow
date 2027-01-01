import assert from 'node:assert/strict'
import {setTimeout as sleep} from 'node:timers/promises'
const base='http://app:8080/api/v1/'
const get=path=>fetch(base+path,{signal:AbortSignal.timeout(5000)})
const post=(path,data,headers={})=>fetch(base+path,{
  method:'POST',headers:{'Content-Type':'application/json','X-TicketFlow':'ticketflow',...headers},
  body:JSON.stringify(data),signal:AbortSignal.timeout(15000)
})
const read=(path,headers)=>fetch(base+path,{headers})
const tokenHeaders=t=>({Authorization:'Bearer '+t})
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
let initial
for(let i=0;i<60;i++){
  try {
    const r=await get('auth/me')
    if(r.status===401) break
  } catch {}
  await sleep(1500)
}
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
assert.equal((await post('auth/login',{...u,password:v.password})).status,401)
const session=await post('auth/login?mode=session',u)
assert.equal(session.status,200)
assert.ok(/HttpOnly/i.test(session.headers.get('set-cookie')))
assert.ok(/SameSite=Strict/i.test(session.headers.get('set-cookie')))
const cookie={Cookie:session.headers.get('set-cookie').split(';')[0]}
assert.equal((await read('auth/me',cookie)).status,200)
assert.equal((await read('admin/stats',cookie)).status,403)
assert.equal((await invalidate(cookie)).status,403)
const signed=await post('auth/login?mode=jwt',v)
assert.equal(signed.status,200)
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
assert.equal(burst.filter(r=>r.status===409).length,4)
const blocked=burst.filter(r=>r.status===429)
assert.equal(blocked.length,6)
const remaining=Math.min(...blocked.map(retry))
await sleep(1200)
assert.ok(retry(await book(id,'A1'))<remaining)
assert.equal((await book(id,'A1',bearer)).status,409)
console.log('PASS concurrent booking limit, decreasing Retry-After and account isolation')
assert.equal((await post('auth/logout',{},cookie)).status,204)
assert.equal((await read('auth/me',cookie)).status,401)
assert.equal((await post('auth/logout',{refreshToken:tokens.refreshToken},bearer)).status,204)
assert.equal((await rotate(tokens.refreshToken)).status,401)
console.log('PASS owner isolation, session logout and refresh revocation')

// The host promotes the isolated first test account after checking the database.
const login=await post('auth/login?mode=jwt',u)
assert.equal(login.status,200)
const admin=tokenHeaders((await login.json()).accessToken)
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

// Four earlier login attempts from this client. Exactly one slot remains.
const logins=await Promise.all(['session','jwt','session','jwt'].map((mode,i)=>
  post('auth/login?mode='+mode,v,{'X-Forwarded-For':'192.0.2.'+(i+1)})))
assert.equal(logins.filter(r=>r.status===200).length,1)
for(const r of logins) if(r.status!==200) retry(r)
console.log('PASS shared login IP limit, concurrent modes and Retry-After')
console.log('READY for Redis outage')
let fallback
for(let i=0;i<60;i++){
  fallback=await get('events')
  if(fallback.headers.get('x-cache')==='BYPASS') break
  await sleep(1000)
}
assert.equal(fallback.status,200)
assert.equal(fallback.headers.get('x-cache'),'BYPASS')
assert.deepEqual(await fallback.json(),rows)
assert.equal((await post('auth/login',u)).status,503)
assert.equal((await book(id,'A2',admin)).status,503)
assert.equal((await book(id,'A2',{})).status,401)
assert.equal((await invalidate(admin)).status,503)
console.log('PASS outage BYPASS, login and booking 503, authentication before limit')
