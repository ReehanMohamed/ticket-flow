import {createHash} from 'node:crypto'
import {mkdir, readFile, writeFile, readdir, unlink, lstat} from 'node:fs/promises'
import {loadEnv} from 'vite'

const origin=loadEnv('production',process.cwd(),'VITE_POSTER_ORIGIN').VITE_POSTER_ORIGIN || ''
const pages=/^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.){1,2}pages\.dev\/?$/i
const worker=/^https:\/\/ticketflow-assets\.reehanmhd9\.workers\.dev\/?$/i
if(origin && !pages.test(origin) && !worker.test(origin))
  throw Error('VITE_POSTER_ORIGIN must be an HTTPS Pages origin or the TicketFlow asset Worker.')

const posters={}
const rules=[]
const generated=/^(?:cricket|technology)-[0-9a-f]{64}\.svg$/
for(const dir of ['public','public/posters','cdn']){
  await mkdir(dir,{recursive:true})
  if((await lstat(dir)).isSymbolicLink()) throw Error('Unexpected output symlink')
  if(dir==='public') continue
  for(const entry of await readdir(dir,{withFileTypes:true})){
    if(!entry.isFile() || !(generated.test(entry.name) || (dir==='cdn' && entry.name==='_headers')))
      throw Error('Unexpected file in '+dir+'. Inspect the output before rebuilding.')
    await unlink(dir+'/'+entry.name)
  }
}
// Only these two checked-in illustrations may enter the CDN upload directory.
for(const name of ['cricket','technology']){
  const file=name+'.svg'
  if(!(await lstat(file)).isFile()) throw Error('Invalid poster source')
  const bytes=await readFile(file)
  const hash=createHash('sha256').update(bytes).digest('hex')
  const version=name+'-'+hash+'.svg'
  posters[name]=version
  for(const dir of ['public/posters','cdn']) await writeFile(dir+'/'+version,bytes,{flag:'wx'})
  rules.push('/'+version+'\n  Cache-Control: public, max-age=31536000, immutable\n')
}
await writeFile('cdn/_headers',rules.join('\n'),{flag:'wx'})
await writeFile('posters.json',JSON.stringify(posters))
console.log('Prepared two versioned posters for local use and Cloudflare.')
