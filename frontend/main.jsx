import React, {useEffect, useState} from 'react'
import {createRoot} from 'react-dom/client'
import './style.css'
import {Account} from './Account.jsx'
import {api,post,remember,requestNotice} from './auth.js'

const date = new Intl.DateTimeFormat('en-GB',{
  timeZone:'Asia/Colombo', dateStyle:'medium', timeStyle:'short'
})
async function read(path){
  const response = await fetch('/api/v1/'+path,{cache:'no-store'})
  if(!response.ok) throw Error('Could not load events. Try again.')
  return response.json()
}

function App(){
  const [user,setUser]=useState(null)
  const [history,setHistory]=useState([])
  const [historyError,setHistoryError]=useState('')
  const [revision,update]=useState(0)
  function identity(account){
    setUser(account);setHistory([]);setHistoryError('')
    select('');report('');setReceipt(null)
  }
  useEffect(()=>{
    let active=true
    if(user) api('bookings/me').then(async r=>{
      if(!r.ok) throw Error()
      const rows=await r.json()
      if(active){setHistory(rows);setHistoryError('')}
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
    <p>All times in Sri Lanka · Sample listings · No payment required</p>
    <Account user={user} change={identity} busy={busy}/>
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
        <button className="confirm" disabled={busy||!selected||!user} onClick={book}>
          {busy?'Please wait…':!user?'Sign in to book':selected?'Confirm '+selected+' · LKR '+current.priceLkr:'Select a seat'}
        </button>
        <div role="status">
          {receipt && <div className="receipt">Booking #{receipt.id} confirmed<br/>{receipt.title} · Seat {receipt.seatLabel}</div>}
          {message && <p className="alert">{message}</p>}
        </div>
      </section>
    </div>
    {user && <section className="account">
      <h2>My bookings</h2>
      {historyError ? <p>{historyError}</p> : history.length===0 ? <p>No bookings yet.</p> :
        history.map(b=><p key={b.id}>#{b.id} · {events.find(e=>e.id===b.eventId)?.title || 'Event '+b.eventId} · Seat {b.seatLabel}</p>)}
    </section>}
  </main>
}
createRoot(document.getElementById('root')).render(<App/>)
