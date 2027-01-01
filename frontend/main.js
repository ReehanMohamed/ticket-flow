import {createElement as h, useState, useEffect} from 'react'
import {createRoot} from 'react-dom/client'
import './style.css'

const format = new Intl.DateTimeFormat('en-GB', {
  timeZone:'Asia/Colombo', dateStyle:'medium', timeStyle:'short'
})
function EventCard({event}) {
  return h('article', null,
    h('div', null,
      h('small',null,format.format(new Date(event.startsAt))+' · '+event.venue),
      h('h2',null,event.title),
      h('span',null,event.available+' seats available')),
    h('strong',null,'LKR '+event.priceLkr))
}
function App(){
  const [events,setEvents] = useState([])
  const [status,setStatus] = useState('Loading events…')
  useEffect(()=>{
    fetch('/api/v1/events').then(response=>{
      if (!response.ok) throw Error()
      return response.json()
    }).then(rows=>{
      setEvents(rows)
      setStatus(rows.length ? '' : 'No upcoming events.')
    }).catch(()=>setStatus('Could not load events. Check the API and refresh.'))
  },[])
  return h('main',null,
    h('header',null,h('b',null,'TicketFlow'),h('small',null,'SRI LANKA  /  DEMO')),
    h('h1',null,'Campus events'),
    h('p',null,'All times in Sri Lanka · Sample listings'),
    status && h('p',{role:'status'},status),
    events.map(event=>h(EventCard,{key:event.id,event})))
}
createRoot(document.getElementById('root')).render(h(App))
