import http from 'k6/http'
import {Counter} from 'k6/metrics'

const counts = ['app-1','app-2','app-3'].map((_,i)=>new Counter('backend_'+(i+1)))
const unknown = new Counter('unknown_backend')
export const options = {
  vus:10, duration:'30s', maxRedirects:0,
  summaryTrendStats:['avg','p(95)','p(99)'],
  thresholds:{
    http_req_failed:['rate==0'], unknown_backend:['count==0'],
    backend_1:['count>0'], backend_2:['count>0'], backend_3:['count>0']
  }
}
http.setResponseCallback(http.expectedStatuses(200))
export default function(){
  const response=http.get('http://nginx/api/v1/events')
  const id=response.headers['X-Instance-Id']
  const index=['app-1','app-2','app-3'].indexOf(id)
  unknown.add(index<0?1:0)
  if(index>=0) counts[index].add(1)
}
