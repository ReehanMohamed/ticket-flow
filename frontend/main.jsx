import React, {useEffect, useState} from 'react'
import {createRoot} from 'react-dom/client'
import './style.css'
import {Account} from './Account.jsx'
import {Analytics} from './Analytics.jsx'
import {api,post,remember,requestNotice} from './auth.js'

import {Discover,Details,Poster,Icon,lkr,format} from './Discover.jsx'

const paymentKey=(accountId,bookingId)=>`tf:mock-pay:${accountId}:${bookingId}`

function TicketDownload({paymentId}){
  const [waiting,setWaiting]=useState(false)
  const [notice,setNotice]=useState('')
  const [retry,setRetry]=useState(false)
  useEffect(()=>{return ()=>controller.abort()},[])
  const [controller]=useState(()=>new AbortController())
  async function download(){
    setWaiting(true)
    setNotice('')
    try {
      const r=await api('payments/'+paymentId+'/ticket',{signal:controller.signal})
      if(r.status===202) throw Error('Ticket processing. Try again in a few seconds.')
      if(r.status===401) throw Error('Please sign in again to download your ticket.')
      if(r.status===404) throw Error('No ticket is available for this receipt.')
      if(!r.ok || !r.headers.get('content-type')?.includes('application/pdf'))
        throw Error('Ticket download failed. Please retry.')
      const url=URL.createObjectURL(await r.blob())
      const link=document.createElement('a')
      link.href=url
      link.download='TicketFlow-'+paymentId+'.pdf'
      link.click()
      setTimeout(()=>URL.revokeObjectURL(url),30000)
      setRetry(false)
      setNotice('PDF download started.')
    } catch(error) {
      setRetry(true)
      setNotice(error instanceof TypeError?'Connection interrupted. Please retry.':error.message)
    } finally {setWaiting(false)}
  }
  return <div className="ticket">
    <button disabled={waiting} onClick={download}>
      {waiting?'Checking ticket…':retry?'Retry ticket download':'Download PDF'}
    </button>
    <span role="status">{notice}</span>
  </div>
}


function TicketQr({id}){
  const [image,setImage]=useState('')
  const [status,tell]=useState('Checking ticket…')
  useEffect(()=>{
    const controller=new AbortController()
    let timer,url
    async function check(){
      try{
        const r=await api('payments/'+id+'/qr',{signal:controller.signal})
        if(controller.signal.aborted)return
        if(r.status===202){
          tell('Generating ticket…')
          timer=setTimeout(check,3000)
          return
        }
        if(!r.ok || !r.headers.get('content-type')?.includes('image/png'))throw Error()
        const blob=await r.blob()
        if(!controller.signal.aborted)setImage(url=URL.createObjectURL(blob))
      }catch{tell('QR unavailable. Refresh history to retry.')}
    }
    check()
    return ()=>{controller.abort();clearTimeout(timer);if(url)URL.revokeObjectURL(url)}
  },[id])
  return image?<img width="116" height="116" alt={'Ticket QR for receipt '+id} src={image}/>:<small role="status">{status}</small>
}

function App(){
  const [view,show]=useState('Discover')
  const [modal,dialog]=useState('')
  const [catalogError,failed]=useState(false)
  const [loading,refreshing]=useState(false)
  function go(name){
    show(name);report('');setPaymentNote('');window.scrollTo(0,0)
  }
  function navigate(name){
    if(name==='My Tickets'&&!user){dialog('wallet');return}
    go(name)
    if(name==='Discover')load()
    if(name==='My Tickets')update(n=>n+1)
  }
  const [user,setUser]=useState(null)
  const [history,setHistory]=useState([])
  const [historyError,setHistoryError]=useState('')
  const [payments,setPayments]=useState([])
  const [paying,setPaying]=useState(null)
  const [paymentNote,setPaymentNote]=useState('')
  const [revision,update]=useState(0)
  function identity(account){
    setUser(account);setHistory([]);setHistoryError('')
    setPayments([]);setPaymentNote('')
    dialog('');report('')
    if(!account){setReceipt(null);go('Discover');load()}
    else if(modal==='wallet')go('My Tickets')
  }
  useEffect(()=>{
    let active=true
    refreshing(!!user)
    if(user) Promise.all(['bookings/me','payments/me'].map(async path=>{
      const response=await api(path)
      if(!response.ok) throw Error()
      return response.json()
    })).then(([rows,receipts])=>{
      if(!active) return
      setHistory(rows);setPayments(receipts);setHistoryError('')
      // A reload can recover a receipt even when the original response was lost.
      for(const receipt of receipts){
        try { sessionStorage.removeItem(paymentKey(user.id,receipt.bookingId)) } catch {}
      }
    }).catch(()=>{if(active)setHistoryError('History unavailable. Sign in again if your session expired.')}).finally(()=>{if(active)refreshing(false)})
    return ()=>{active=false}
  },[user,revision])
  const [events, setEvents] = useState([])
  const [current, setCurrent] = useState(null)
  const [seats, setSeats] = useState([])
  const [selected, select] = useState('')
  const [busy, setBusy] = useState(true)
  const [message, report] = useState('')
  const [receipt, setReceipt] = useState(null)


  const version=React.useRef(0)
  async function load(id,quiet=false){
    const seq=++version.current
    if(!quiet)setBusy(true)
    try{
      const [rows,places]=await Promise.all(['events',...(id?['events/'+id+'/seats']:[])].map(async path=>{
        const r=await api(path)
        if(!r.ok)throw Error()
        return r.json()
      }))
      if(seq!==version.current)return
      setEvents(rows);failed(false)
      if(id){
        setCurrent(rows.find(e=>e.id===id))
        setSeats(places)
        select(old=>places.some(s=>s.label===old&&s.available)?old:'')
      }
    }catch{if(seq===version.current)failed(true)}
    finally{if(seq===version.current)setBusy(false)}
  }
  useEffect(()=>{
    api('auth/me').then(async r=>{if(r.ok)setUser(await r.json())}).catch(()=>{})
    load()
  },[])
  useEffect(()=>{
    if(view!=='Discover'||busy)return
    const timer=setInterval(()=>{if(!document.hidden)load(null,true)},15000)
    return ()=>clearInterval(timer)
  },[view,busy])
  function open(e){
    select('');setSeats([]);setCurrent(e);go('Seats');load(e.id)
  }
  function checkout(b){
    setReceipt(b);go('Checkout')
  }
  async function pay(bookingId){
    if(!user || paying!==null || busy) return
    setPaying(bookingId)
    setPaymentNote('')
    const name=paymentKey(user.id,bookingId)
    let key
    try {
      key=sessionStorage.getItem(name) || crypto.randomUUID()
      sessionStorage.setItem(name,key)
    } catch {
      setPaymentNote('Enable session storage to retry safely. No payment was sent.')
      setPaying(null)
      return
    }
    try {
      const options=post({bookingId})
      options.headers['Idempotency-Key']=key
      const response=await api('payments',options)
      if(response.status===401){
        remember(null);identity(null);report('Sign in again to check your reservation.')
        return
      }
      if(response.status===200 || response.status===201){
        const result=await response.json()
        setReceipt(current=>current?.id===bookingId?null:current)
        go('My Tickets');setPaymentNote('Simulated payment confirmed. Receipt #'+result.id+' · LKR '+result.amountLkr)
        setHistory(rows=>rows.map(b=>b.id===bookingId?{...b,status:'CONFIRMED'}:b))
        try { sessionStorage.removeItem(name) } catch {}
        update(n=>n+1)
      } else if(response.status===409 || response.status===404){
        setPaymentNote('Reservation unavailable or already paid. Check your booking and payment history.')
        update(n=>n+1)
      } else {
        setPaymentNote('Payment not confirmed. Try Mock Pay again to reuse the same request.')
      }
    } catch {
      setPaymentNote('Response lost. Retry Mock Pay with the same request or refresh to check history.')
    } finally { setPaying(null) }
  }

  async function book(){
    if(!selected || busy) return
    setBusy(true)
    report('')
    setReceipt(null)
    try {
      const response = await api('bookings',post({eventId:current.id,seatLabel:selected}))
      const notice=requestNotice(response,'booking')
      if(notice){
        report(notice)
        setBusy(false)
        return
      }
      if(response.status===401){
        remember(null);setUser(null);dialog('signin');report('Session expired. Please sign in again.')
      } else if(response.status===403) report('Booking not permitted.')
      else if(response.status===201) {
        const booking = await response.json()
        checkout(booking);setBusy(false)
        update(n=>n+1);return
      } else if(response.status===409) report('Someone booked '+selected+' first. Pick another seat.')
      else if(response.status===404) report('This event or seat is no longer listed.')
      else if(response.status===400) report('Invalid selection. Please choose again.')
      else report('Booking status unknown. Check availability before retrying.')
    } catch { report('Connection interrupted. Booking status unknown. Check before retrying.') }
    await load(current.id)
  }


  const locked=busy||paying!==null
  const eventFor=b=>events.find(e=>e.id===b.eventId)
  const event=receipt&&eventFor(receipt)
  const selectedCount=seats.filter(s=>s.available).length
  return <>
    <div className="top"><header className="nav wrap">
      <button disabled={locked} className="brand" onClick={()=>navigate('Discover')}>
        <svg width="38" height="38" viewBox="0 0 40 40" aria-hidden="true">
          <rect x="3" y="9" width="32" height="23" rx="5" fill="#a4e740" transform="rotate(-23 19 20)"/>
          <path d="M5 13q0-4 4-4h25q4 0 4 4v5a4 4 0 0 0 0 8v4q0 4-4 4H9q-4 0-4-4v-4a4 4 0 0 0 0-8z" fill="#025744"/>
          <path d="M26 10v23" stroke="#dbff89" strokeWidth="2" strokeDasharray="3 3"/>
          <path d="M11 17h10m-10 5h7" stroke="white" strokeWidth="2.5"/>
        </svg>TicketFlow</button>
      <nav>{['Discover','My Tickets',...(user?.role==='ADMIN'?['Analytics']:[])].map(name=>
        <button key={name} disabled={locked} aria-current={view===name?'page':undefined} onClick={()=>navigate(name)}>
          {name!=='Analytics'&&<Icon name={name==='Discover'?'compass':'ticket'}/>}{name}</button>)}</nav>
      <div className="pair">{!user&&<button className="plain" onClick={()=>dialog('signin')}>Sign in</button>}
        <button className="primary" disabled={locked} onClick={()=>dialog(user?'account':'register')}>
          {user?<><Icon name="user"/>Account</>:'Create account'}</button></div>
    </header></div>
    {modal&&<Account user={user} change={identity} busy={locked} close={()=>dialog('')} register={modal==='register'}/>}
    <main className="wrap">
      {catalogError&&<p role="alert">Availability unavailable. <button onClick={()=>load(view==='Seats'?current?.id:null)}>Retry</button></p>}
      {message&&<p role="status" className="alert">{message}</p>}
      {view==='Discover'&&(busy&&!events.length?<p role="status">Loading events…</p>:<Discover events={events} open={open}/>)}
      {view==='Analytics'&&user?.role==='ADMIN'&&<Analytics key={user.id}/>}
      {view==='Seats'&&current&&<>
        <button className="back" disabled={locked} onClick={()=>navigate('Discover')}><Icon name="prev"/>All events</button>
        <div className="split"><section className="panel">
          <header><h2>Choose your seat</h2><button disabled={locked} onClick={()=>{report('');load(current.id)}}><Icon name="refresh"/>Refresh</button></header>
          <div className="stage">{/cricket|cup/i.test(current.title)?'Playing field':'Stage'}</div>
          <div className="seats">{seats.map(s=><button key={s.label} aria-pressed={s.label===selected}
            className={s.available?'':'taken'} disabled={!s.available||locked||catalogError}
            aria-label={s.label+(s.available?' available':' booked')} onClick={()=>{select(selected===s.label?'':s.label);report('')}}>{s.label}</button>)}</div>
          <div className="legend"><span>Available</span><span>Selected</span><span>Booked</span></div>
          <p role="status">{busy?'Refreshing…':selectedCount?selectedCount+' seats available':'Sold out'}</p>
        </section><aside className="panel summary"><Poster event={current}/><h3>{current.title}</h3><Details event={current}/>
          <div className="line">Selected seat <b>{selected||'—'}</b></div><div className="line">Ticket price <b>{lkr(current.priceLkr)}</b></div>
          <button className="primary" disabled={locked||!selected||catalogError} onClick={user?book:()=>dialog('signin')}>
            {user?'Reserve seat':'Sign in to reserve'}<Icon name="arrow"/></button>
        </aside></div>
      </>}
      {paymentNote&&<p className="notice" role="status">{paymentNote}</p>}
      {view==='Checkout'&&receipt&&user&&<>
        <button className="back" disabled={locked} onClick={()=>navigate('My Tickets')}><Icon name="prev"/>My Tickets</button>
        <div className="split"><section className="panel summary">
          {event&&<Poster event={event}/>}<h2>{event?.title||'Event #'+receipt.eventId}</h2>
          {event&&<Details event={event}/>}<div className="line">Seat <b>{receipt.seatLabel}</b></div>
        </section><aside className="panel summary"><h2>Checkout</h2>
          <div className="line">Booking <b>#{receipt.id}</b></div><div className="line">Saved ticket price <b>{lkr(receipt.priceLkr)}</b></div>
          <div className="line total">Total <b>{lkr(receipt.priceLkr)}</b></div>
          <button className="primary" disabled={locked} onClick={()=>pay(receipt.id)}>{paying?'Processing…':'Mock Pay · '+lkr(receipt.priceLkr)}</button>
          <p>Simulated payment only. No money will be charged.</p>
        </aside></div>
      </>}
      {view==='My Tickets'&&user&&<>
        <header className="sectionHead"><h2>My Tickets</h2><button disabled={loading} onClick={()=>update(n=>n+1)}><Icon name="refresh"/>Refresh history</button></header>
        {loading?<p>Loading tickets…</p>:historyError?<p role="alert">{historyError}</p>:<>
          {!history.length&&<p className="panel">Your reserved seats will appear here.</p>}
          {history.map(b=>{
            const e=eventFor(b), paid=payments.find(p=>p.bookingId===b.id)
            const pending=b.status==='PENDING'&&b.priceLkr!=null
            return <article className="panel pass" key={b.id}>
              {e&&<Poster event={e}/>}<div>
                <small>{pending?'Reserved · Payment pending':b.priceLkr==null?'Confirmed · Legacy booking':'Confirmed'}</small>
                <h3>{e?.title||'Event #'+b.eventId}</h3>{e&&<Details event={e}/>}
                <p>Seat <b>{b.seatLabel}</b> · Booking #{b.id}{paid&&' · Receipt #'+paid.id}</p>
              </div>
              {pending&&<button className="primary" onClick={()=>checkout(b)}>Checkout · {lkr(b.priceLkr)}</button>}
              {paid&&<div className="entry"><TicketQr id={paid.id}/><TicketDownload paymentId={paid.id}/></div>}
            </article>
          })}
          <h3>Payment history</h3>
          {!payments.length&&<p>No payments yet.</p>}
          {payments.map(p=><div className="line" key={p.id}><span>Receipt #{p.id} · Booking #{p.bookingId}<br/><small>{format(p.paidAt)} · Simulated</small></span>
            <b>{lkr(p.amountLkr)}</b></div>)}
        </>}
      </>}
    </main>
    <footer className="wrap">TicketFlow · Sri Lanka &nbsp; / &nbsp; All times in Asia/Colombo · Simulated payments</footer>
  </>
}
createRoot(document.getElementById('root')).render(<App/>)
