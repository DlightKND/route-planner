import {buildSnapshot, slimMeasure} from '../../../src/core/track-snapshot.js';

const directions='https://api.heigit.org/openrouteservice/v2/directions/driving-car/geojson';
const nextSlice=Symbol('next slice');

// A request can only consume a ticket that was minted on the status change.
// Both the trip identity and all inputs come from Postgres, never the caller.
export function createWorker({url,key,ors,request=fetch,now=Date.now}){
  return async function handle(req){
    const reply=status=>new Response(null,{status});
    if(req.method!=='POST')return reply(405);
    const ticket=req.headers.get('x-gps-job')||'';
    if(!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(ticket))return reply(401);
    if(!url||!key||!ors)return reply(503);

    async function step(action,payload={}){
      const res=await request(url+'/rest/v1/rpc/trip_gps_build_step',{
        method:'POST',headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json'},
        body:JSON.stringify({p_ticket:ticket,p_action:action,p_payload:payload}),
        signal:AbortSignal.timeout(15000)
      });
      if(!res.ok)throw Error('Database operation failed');
      return res.json();
    }

    try{
      const job=await step('claim');
      if(!job)return reply(403);
      if(job.state!=='running')return reply(204);
      const cache=new Map(job.routes);
      const start=now();
      let count=0;
      // Leave headroom under the routing and HTTP limits. Persist only the
      // already fetched route pairs, never an incomplete mileage or stop list.
      const post=async body=>{
        if(count>=35 || now()-start>=60000)throw nextSlice;
        count++;
        const res=await request(directions,{
          method:'POST',headers:{Authorization:ors,'Content-Type':'application/json'},
          body:JSON.stringify(body),signal:AbortSignal.timeout(20000)
        });
        if(!res.ok)throw Object.assign(Error('Routing failed'),{status:res.status,raw:await res.text()});
        return res.json();
      };
      let result;
      try{
        result=await buildSnapshot(job.context,job.points,job.settings,{cache,post,previousRequests:cache.size});
      }catch(error){
        await step(error===nextSlice?'continue':'retry',{routes:[...cache],reason:'routing'});
        return reply(202);
      }
      if(!result.ok||result.measure.presence.quality.accepted<2){
        await step('retry',{reason:'unreliable',routes:[...cache]});
        return reply(202);
      }
      await step('save',{track:slimMeasure(result.measure),km:result.km,note:result.note});
      return reply(204);
    }catch{
      // The lease will expire even after a crash or a lost commit response.
      // No GPS, routing responses or credentials in logs or HTTP responses.
      console.error('GPS first build database call failed');
      return reply(503);
    }
  };
}
