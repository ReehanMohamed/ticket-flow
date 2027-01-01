import React, {useEffect, useState} from 'react'
import {createRoot} from 'react-dom/client'
import './style.css'
import {Account} from './Account.jsx'
import {Analytics} from './Analytics.jsx'
import {api,post,remember,requestNotice} from './auth.js'

const date = new Intl.DateTimeFormat('en-GB',{
  timeZone:'Asia/Colombo', dateStyle:'medium', timeStyle:'short'
})
async function read(path){
  const response = await fetch('/api/v1/'+path,{cache:'no-store'})
  if(!response.ok) throw Error('Could not load events. Try again.')
  return response.json()
}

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
      {waiting?'Checking ticket…':retry?'Retry ticket download':'Download QR Ticket'}
    </button>
    <span role="status">{notice}</span>
  </div>
}

function App(){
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
    select('');report('');setReceipt(null)
  }
  useEffect(()=>{
    let active=true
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
    }).catch(()=>{if(active)setHistoryError('History unavailable. Sign in again if your session expired.')})
    return ()=>{active=false}
  },[user,revision])
  const [events, setEvents] = useState([])
  const [current, setCurrent] = useState(null)
  const [seats, setSeats] = useState([])
  const [selected, select] = useState('')
  const [busy, setBusy] = useState(true)
  const [message, report] = useState('')
  const [receipt, setReceipt] = useState(null)

  async function load(id){
    setBusy(true)
    select('')
    setSeats([])
    try {
      const rows = await read('events')
      setEvents(rows)
      const event = rows.find(e=>e.id===id) || rows[0]
      setCurrent(event)
      if(event) setSeats(await read('events/'+event.id+'/seats'))
      else report('No events available.')
    } catch {
      report('Could not refresh availability. Try again.')
    } finally { setBusy(false) }
  }
  useEffect(()=>{
    api('auth/me').then(async r=>{if(r.ok)setUser(await r.json())})
      .catch(()=>{}).finally(()=>load())
  },[])

  function change(id){
    setReceipt(null)
    report('')
    load(id)
    update(n=>n+1)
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
        setPaymentNote('Simulated payment confirmed. Receipt #'+result.id+' · LKR '+result.amountLkr)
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
        remember(null);identity(null);report('Session expired. Please sign in again.')
      } else if(response.status===403) report('Booking not permitted.')
      else if(response.status===201) {
        const booking = await response.json()
        setReceipt({...booking,title:current.title})
        update(n=>n+1)
      } else if(response.status===409) report('Someone booked '+selected+' first. Pick another seat.')
      else if(response.status===404) report('This event or seat is no longer listed.')
      else if(response.status===400) report('Invalid selection. Please choose again.')
      else report('Booking status unknown. Check availability before retrying.')
    } catch { report('Connection interrupted. Booking status unknown. Check before retrying.') }
    await load(current.id)
  }

  return <main>
    <header><b>TicketFlow<span>.</span></b><small>SRI LANKA &nbsp; / &nbsp; DEMO</small></header>
    <h1>Campus events</h1>
    <p>All times in Sri Lanka · Simulated payments only · No real money or card details</p>
    <Account user={user} change={identity} busy={busy||paying!==null}/>
    {user?.role==='ADMIN' && <Analytics key={user.id}/>}
    <div className="grid">
      <section aria-label="Events">
        {events.map(e=><button key={e.id} className="event" disabled={busy}
          aria-pressed={current?.id===e.id} onClick={()=>change(e.id)}>
          <small>{date.format(new Date(e.startsAt))} · {e.venue}</small>
          <strong>{e.title}</strong>
          <span>{e.available} available · LKR {e.priceLkr}</span>
        </button>)}
      </section>
      <section className="panel" aria-label="Seat selection">
        <header><h2>Choose a seat</h2>
          <button disabled={busy} onClick={()=>change(current?.id)}>Refresh</button></header>
        <p>{current?.title}</p>
        <div className="seats">
          {seats.map(s=><button key={s.label} disabled={busy||!s.available}
            className={s.available?'':'taken'} aria-pressed={selected===s.label}
            aria-label={s.label+(s.available?' available':' booked')}
            onClick={()=>{select(s.label);report('');setReceipt(null)}}>{s.label}</button>)}
        </div>
        <p>Crossed out seats are booked.</p>
        <button className="confirm" disabled={busy||paying!==null||!selected||!user} onClick={book}>
          {busy?'Please wait…':!user?'Sign in to book':selected?'Reserve Seat '+selected+' · LKR '+current.priceLkr:'Select a seat'}
        </button>
        <div role="status">
          {receipt && <div className="receipt">Reservation #{receipt.id} · Pending mock payment<br/>{receipt.title} · Seat {receipt.seatLabel} · LKR {receipt.priceLkr}<br/>Use Mock Pay under My Bookings.</div>}
          {message && <p className="alert">{message}</p>}
        </div>
      </section>
    </div>
    {user && <section className="account">
      <h2>My Bookings</h2>
      <div role="status">{paymentNote && <p className="receipt">{paymentNote}</p>}</div>
      {historyError ? <p>{historyError}</p> : history.length===0 ? <p>No bookings yet.</p> :
        history.map(b=><div className="booking" key={b.id}>
          <div>#{b.id} · {events.find(e=>e.id===b.eventId)?.title || 'Event '+b.eventId} · Seat {b.seatLabel}
            <small>{b.priceLkr==null?'Confirmed · Legacy booking':b.status==='PENDING'?'Pending mock payment':'Confirmed'}</small>
          </div>
          {b.status==='PENDING' && b.priceLkr!=null &&
            <button className="primary" disabled={busy||paying!==null} onClick={()=>pay(b.id)}>
              {paying===b.id?'Processing…':'Mock Pay · LKR '+b.priceLkr}
            </button>}
        </div>)}
      <h2 className="payments">Payment history</h2>
      <small>Simulated receipts only</small>
      {!historyError && (payments.length===0 ? <p>No simulated payments yet.</p> :
        payments.map(p=><div key={p.id} className="booking">
          <div>Receipt #{p.id} · Booking #{p.bookingId} · LKR {p.amountLkr}
            <small>{date.format(new Date(p.paidAt))}</small></div>
          <TicketDownload paymentId={p.id}/>
        </div>))}
    </section>}
  </main>
}
createRoot(document.getElementById('root')).render(<App/>)
