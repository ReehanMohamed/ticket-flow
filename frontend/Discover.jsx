import React, {useEffect,useState} from 'react'
import posters from './posters.json'

const paths={
  calendar:'M4 5h16v16H4zM8 3v4m8-4v4M4 10h16',
  pin:'M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0M15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  ticket:'M2 5h20v5a2 2 0 0 0 0 4v5H2v-5a2 2 0 0 0 0-4zM15 5v2m0 4v2m0 4v2',
  search:'M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0M16 16l6 6',
  arrow:'M4 12h16m-7-7 7 7-7 7', next:'M9 5l7 7-7 7', prev:'M15 5l-7 7 7 7',
  refresh:'M21 10a9 9 0 1 0-1 7M21 4v6h-6',close:'M5 5l14 14M19 5 5 19',
  user:'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21a8 7 0 0 1 16 0',
  compass:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M16 8l-2 6-6 2 2-6z',
  star:'M12 2q1 9 10 10-9 1-10 10Q11 13 2 12q9-1 10-10z',
  download:'M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5',
  time:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 6v6l4 2'
}
export function Icon({name}){
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]}/></svg>
}
const origin=(import.meta.env.VITE_POSTER_ORIGIN || '').replace(/\/$/,'')
export const lkr=n=>'LKR '+n.toLocaleString('en-US')
export const format=(t,options={dateStyle:'medium',timeStyle:'short'})=>
  new Intl.DateTimeFormat('en-GB',{...options,timeZone:'Asia/Colombo'}).format(new Date(t))
const category=e=>/cricket|sport|cup|football|match/i.test(e.title)?'Sports':
  /tech|coding|comput|hackathon|software/i.test(e.title)?'Technology':'Other'

export function Poster({event,featured=false}){
  const file=category(event)==='Sports'?posters.cricket:posters.technology
  const local='/posters/'+file
  return <img key={file} className="poster" alt="" width="960" height="540" referrerPolicy="no-referrer"
    loading={featured?'eager':'lazy'} fetchPriority={featured?'high':'auto'}
    src={origin?origin+'/'+file:local} onError={e=>{
      if(e.currentTarget.getAttribute('src')!==local)e.currentTarget.src=local
    }}/>
}
export function Details({event:e}){
  return <div className="details">
    <span><Icon name="calendar"/>{format(e.startsAt,{weekday:'short',day:'numeric',month:'short',year:'numeric'})}</span>
    <span><Icon name="time"/>{format(e.startsAt,{hour:'numeric',minute:'2-digit',hour12:true}).toUpperCase()}</span>
    <span><Icon name="pin"/>{e.venue}</span>
  </div>
}
function Hero({events,open}){
  const [index,set]=useState(0)
  const [paused,pause]=useState(false)
  const count=events.length
  const e=events[index%count]
  useEffect(()=>{
    if(paused || count<2 || matchMedia('(prefers-reduced-motion: reduce)').matches)return
    const timer=setInterval(()=>set(i=>(i+1)%count),9000)
    return ()=>clearInterval(timer)
  },[paused,count])
  return <section className="hero" aria-label="Featured events" onMouseEnter={()=>pause(true)}
    onMouseLeave={()=>pause(false)} onFocus={()=>pause(true)}>
    <Poster event={e} featured/>
    <div className="copy">
      <div className="eyebrow"><Icon name="star"/> Featured event</div>
      <h1>{e.title}</h1><Details event={e}/>
      <div className="actions"><button className="lime" disabled={!e.available} onClick={()=>open(e)}>
        {e.available?'Get tickets':'Sold out'} <Icon name="arrow"/></button><b>{lkr(e.priceLkr)}</b></div>
    </div>
    {count>1 && <div className="carousel">
      <div className="dots">{events.map((item,i)=><button key={item.id} aria-label={'Feature '+item.title}
        aria-pressed={i===index%count} onClick={()=>set(i)}/>)}</div>
      <div className="pair">{[-1,1].map(n=><button key={n} aria-label={n===1?'Next event':'Previous event'}
        onClick={()=>set((index+n+count)%count)}><Icon name={n===1?'next':'prev'}/></button>)}</div>
    </div>}
  </section>
}
export function Discover({events,open}){
  const [query,search]=useState('')
  const [filter,choose]=useState('All events')
  const upcoming=events.filter(e=>Date.parse(e.startsAt)>=Date.now())
  const visible=upcoming.filter(e=>(filter==='All events'||filter===category(e)) &&
    (e.title+' '+e.venue).toLowerCase().includes(query.trim().toLowerCase()))
  return <>
    {upcoming.length>0 && <Hero events={upcoming} open={open}/>}
    <header className="sectionHead"><h2>Upcoming events</h2>
      <label className="search"><Icon name="search"/><input aria-label="Search events or venues" type="search"
        placeholder="Search events or venues" value={query} onChange={e=>search(e.target.value)}/></label>
    </header>
    <div className="filters">{['All events',...new Set(upcoming.map(category))].map(c=>
      <button key={c} aria-pressed={filter===c} onClick={()=>choose(c)}>{c}</button>)}</div>
    <div className="cards">{visible.map(e=><button className="card" key={e.id} disabled={!e.available} onClick={()=>open(e)}>
      <div className="art"><Poster event={e}/><div className="stamp">{format(e.startsAt,{month:'short'})}<b>{format(e.startsAt,{day:'2-digit'})}</b></div>
      <span className="tag">{category(e)}</span></div>
      <div className="body"><h3>{e.title}</h3><Details event={e}/>
        <div className="price"><b>{lkr(e.priceLkr)}</b><span className="availability">{e.available?e.available+' seats left':'Sold out'}</span>
          <span className="circle"><Icon name="arrow"/></span></div>
      </div>
    </button>)}</div>
    {!visible.length && <p className="panel">{upcoming.length?'No matching events. Try a different title, venue or category.':'No upcoming events yet.'}</p>}
  </>
}
