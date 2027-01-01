import React, {useEffect, useState} from 'react'
import {api} from './auth.js'

const numbers = new Intl.NumberFormat('en-LK')
const clock = new Intl.DateTimeFormat('en-GB', {timeZone:'Asia/Colombo', timeStyle:'medium'})

export function Analytics(){
  const [data,setData]=useState(null)
  const [error,setError]=useState('')
  useEffect(()=>{
    const controller=new AbortController()
    let running=false
    async function refresh(){
      if(running) return
      running=true
      try {
        const response=await api('admin/analytics',{signal:controller.signal})
        if(response.status===401 || response.status===403){
          setData(null)
          setError('Admin access required. Please sign in again.')
          return
        }
        if(!response.ok) throw Error()
        const snapshot=await response.json()
        setData(snapshot)
        setError('')
      } catch {
        if(!controller.signal.aborted) setError('Analytics unavailable. Retrying in five seconds.')
      } finally {running=false}
    }
    refresh()
    const timer=setInterval(refresh,5000)
    return ()=>{clearInterval(timer);controller.abort()}
  },[])

  const peak=data?.events[0]?.bookings || 1
  return <section className="analytics" aria-label="Admin analytics">
    <header>
      <h2>Event analytics</h2>
      {data && <small className={data.pending?'pending':''}>
        {data.pending?numbers.format(data.pending)+' pending':'Up to date'}
      </small>}
    </header>
    {error && <p role="alert">{error}</p>}
    {!data && !error && <p role="status">Loading analytics…</p>}
    {data && <>
      <dl className="metrics">
        {[[ 'Bookings',data.bookings ],['Successful payments',data.payments],
          ['Tickets issued',data.tickets],['Mock revenue · LKR',data.revenueLkr]].map(([label,value])=>
          <div key={label}><dt>{label}</dt><dd>{numbers.format(value)}</dd></div>)}
      </dl>
      <h3>Most booked events</h3>
      {data.events.length===0 && <p>No events yet.</p>}
      <ol className="ranking">
        {data.events.map(event=><li key={event.eventId}>
          <div><span>{event.title}</span><b>{numbers.format(event.bookings)} bookings</b></div>
          <div className="track" aria-hidden="true"><i style={{width:(event.bookings/peak*100)+'%'}}/></div>
          <small>{event.payments} payments · {event.tickets} tickets · LKR {numbers.format(event.revenueLkr)}</small>
        </li>)}
      </ol>
      <small>Last updated {clock.format(new Date(data.updatedAt))} · Sri Lanka · Refreshes every 5s</small>
    </>}
  </section>
}
