import React, {useState} from 'react'
import {post,remember,mode,logout,renew,requestNotice} from './auth.js'

export function Account({user,change,busy,register,close}){
  const [signup,setSignup]=useState(register)
  const [note,tell]=useState('')
  const [waiting,wait]=useState(false)
  async function run(action){
    wait(true);tell('')
    try{await action()}catch(e){tell(e.message||'Try again.')}finally{wait(false)}
  }
  function submit(e){
    e.preventDefault()
    const form=e.currentTarget
    const {email,password,method}=Object.fromEntries(new FormData(form))
    run(async()=>{
      const options=post({email,password})
      if(signup){
        const created=await fetch('/api/v1/auth/register',options)
        if(created.status===409) throw Error('Email already registered. Sign in instead.')
        if(!created.ok) throw Error('Check email and password (12 characters minimum, 72 bytes maximum).')
        setSignup(false)
      }
      const r=await fetch('/api/v1/auth/login?mode='+method,options)
      const notice=requestNotice(r,'sign-in')
      if(notice) throw Error((signup?'Account created. ':'')+notice)
      if(!r.ok) throw Error('Sign-in failed. Check email and password.')
      const data=await r.json()
      form.reset()
      remember(data)
      change(data.user)
    })
  }
  const dialog=React.useRef(null)
  React.useEffect(()=>{dialog.current.showModal()},[])
  return <dialog ref={dialog} onCancel={e=>{e.preventDefault();if(!waiting)close()}} aria-labelledby="authTitle">
    <header><h2 id="authTitle">{user?'Your account':signup?'Create account':'Sign in'}</h2>
    <button disabled={waiting} onClick={close} aria-label="Close">×</button></header>
    {user ? <div className="row">
      <strong>{user.email} · {mode().toUpperCase()}</strong>
      {mode()==='jwt' && <button disabled={busy||waiting} onClick={()=>run(async()=>{
        await renew();tell('Access token renewed.')
      })}>Renew token</button>}
      <button disabled={busy||waiting} onClick={()=>run(async()=>{
        await logout();change(null)
      })}>Sign out</button>
    </div> : <form onSubmit={submit}>
      <fieldset disabled={waiting||busy} className="row">
        <label>Email<input type="email" name="email" autoComplete="username" required/></label>
        <label>Password<input type="password" name="password" minLength="12" required
          placeholder="12+ characters" autoComplete={signup?'new-password':'current-password'}/></label>
        <label>Login mode<select name="method"><option value="session">Session</option>
          <option value="jwt">JWT</option></select></label>
        <button className="primary">{signup?'Create account':'Sign in'}</button>
        <button type="button" onClick={()=>{setSignup(!signup);tell('')}}>{signup?'Back to sign in':'Register'}</button>
      </fieldset>
    </form>}
    {note && <p role="status">{note}</p>}
  </dialog>
}
