// Keep JWT credentials in this tab's memory. A reload ends the JWT demo.
let login = null
let pending = null
export function remember(value){ login = value }
export function mode(){ return login?.mode || 'session' }
export function requestNotice(response, action){
  if(response.status===429){
    const seconds=Number(response.headers.get('Retry-After'))
    const wait=seconds>0 ? 'in '+seconds+' second'+(seconds===1?'':'s') : 'shortly'
    return 'Too many '+action+' attempts. Try again '+wait+'.'
  }
  if(response.status===503) return 'The '+action+' service is temporarily unavailable. Please try again later.'
  return ''
}
export function post(body){
  return {method:'POST',headers:{'Content-Type':'application/json','X-TicketFlow':'ticketflow'},
    body:JSON.stringify(body)}
}
export function renew(){
  if(!login?.refreshToken) return Promise.reject(Error('Please sign in again.'))
  const previous = login
  if(!pending) pending = (async()=>{
    const response = await fetch('/api/v1/auth/refresh',post({refreshToken:previous.refreshToken}))
    if(!response.ok) throw Error('Please sign in again.')
    const next = await response.json()
    if(login!==previous) throw Error('Login changed.')
    login = next
  })().finally(()=>{pending=null})
  return pending
}
export async function api(path,options={}){
  const send=()=>fetch('/api/v1/'+path,{...options,cache:'no-store',headers:{
    ...options.headers,...(login?.accessToken?{Authorization:'Bearer '+login.accessToken}:{})
  }})
  const original = login
  const response=await send()
  if(response.status!==401 || !original?.refreshToken) return response
  if(login===original){
    try{ await renew() }catch{return response}
  }
  if(login?.user.id!==original.user.id) return response
  return send()
}
export async function logout(){
  const result=await fetch('/api/v1/auth/logout',post({refreshToken:login?.refreshToken}))
  if(!result.ok) throw Error('Logout failed. Please retry.')
  login=null
}
