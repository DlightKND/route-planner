import {describe,it,expect} from 'vitest';
import {handler,snapshot} from '../supabase/functions/stats-ai/handler.js';
import {financialTotals,periodTotals,requestAi} from '../src/statistics-ai.js';

const key='sk-'+'sample'.repeat(7);
function totals(){
 const row={plan:30,fact:35,complete:true,title:'PRIVATE',pending:{total:0,source:'PRIVATE'}};
 return {...periodTotals({from:'2026-12-01',to:'2026-12-16'},['PRIVATE'],{
  load:{...row,cap:40,overPlan:0,overFact:{total:4,who:['PRIVATE']}},
  metrics:['norm','road','presence','km','trip'].map(k=>({...row,key:k}))
 },{tasks:3,accepted:3,trips:2,completed:2,sources:['PRIVATE']},{unknown:0}),
 finance:financialTotals({plan:{revenue:800,cost:500},fact:{revenue:800,cost:450},complete:true,tasks:['PRIVATE']},'грн')};
}
const send=(action,stats,extras={})=>new Request('https://example.org',{method:'POST',
 headers:{authorization:'Bearer access'},body:JSON.stringify({action,stats,...extras})});
const config={url:'https://db.example.org',anon:'anon',service:'service'};
describe('period interpretation',()=>{
 it('keeps only totals and separates individual overtime, total fund and money',()=>{
  const data=totals();
  expect(JSON.stringify(data)).not.toContain('PRIVATE');
  const s=snapshot(data);
  expect(s.load.delta).toBe(5);expect(s.aboveFund).toBe(0);expect(s.overtime.fact).toBe(4);
  expect(s.finance.net).toEqual({plan:300,fact:350,delta:50});
  expect(s.finance.cost.delta).toBe(-50);
 });
 it('does not infer savings on missing, incomplete or unaccepted work',()=>{
  const data=totals();data.trip.fact=null;data.road.pending=2;data.road.fact=1;
  data.finance.complete=false;data.load.complete=false;
  const s=snapshot(data);
  expect(snapshot({...data,fund:30}).aboveFund).toBe(5);
  expect([s.trip.delta,s.road.delta,s.finance.net.delta,s.finance.cost.delta,s.aboveFund]).toEqual(Array(5).fill(null));
 });
 it('rejects free text and malformed dates, drops extra fields',()=>{
  const data=totals();
  expect(()=>snapshot({...data,from:'2026-02-30'})).toThrow();
  expect(()=>snapshot({...data,km:{plan:'prompt'}})).toThrow();
  expect(snapshot({...data,prompt:'PRIVATE'})).toEqual(snapshot(data));
 });
 it('rejects anonymous calls and refuses inactive users before contacting OpenAI',async()=>{
  const calls=[];
  const run=handler(config,async(url,opts)=>{
   calls.push(url);
   return Response.json(url.endsWith('/user')?{id:'verified'}:{code:'forbidden'});
  });
  expect((await run(new Request('https://example.org',{method:'POST'}))).status).toBe(401);
  expect(calls).toHaveLength(0);
  expect((await run(send('analyze',totals()))).status).toBe(403);expect(calls).toHaveLength(2);
 });
 it('uses the server user, discards raw keys and does not charge to configure',async()=>{
  const calls=[];
  const run=handler(config,async(url,opts)=>{
   if(url.endsWith('/user'))return Response.json({id:'verified'});
   calls.push(JSON.parse(opts.body));
   return Response.json({configured:true,key});
  });
  for(const action of ['save','status','delete']){
   const response=await run(send(action,null,{key,id:'other'}));
   expect(await response.json()).toEqual({configured:true});
  }
  expect(calls.map(c=>c.p_actor)).toEqual(['verified','verified','verified']);
  expect(calls.map(c=>c.p_key)).toEqual([key,null,null]);
 });
 it('uses fixed instructions, handles Responses API content and redacts upstream errors',async()=>{
  let outgoing,fail=false;
  const run=handler(config,async(url,opts)=>{
   if(url.endsWith('/user'))return Response.json({id:'verified'});
   if(url.endsWith('/stats_ai_access'))return Response.json({key});
   outgoing={url,...opts};
   if(fail)return Response.json({error:key},{status:401});
   return Response.json({status:'completed',output:[{type:'reasoning'},{content:[{type:'output_text',
    text:JSON.stringify({summary:'a',connections:'b',checks:'c',extra:key})}]}]});
  });
  expect(await (await run(send('analyze',{...totals(),notes:'PRIVATE'}))).json()).toEqual({answer:{summary:'a',connections:'b',checks:'c'}});
  expect(outgoing.url).toBe('https://api.openai.com/v1/responses');
  expect(outgoing.body).not.toContain('PRIVATE');expect(outgoing.body).not.toContain(key);
  expect(JSON.parse(outgoing.body).store).toBe(false);
  fail=true;
  expect(await (await run(send('analyze',totals()))).json()).toEqual({code:'key'});
  expect((await requestAi({functions:{invoke:async()=>{throw Error(key)}}},{action:'status'})).code).toBe('service');
 });
});

import {analysisDrivers} from '../src/statistics-ai.js';
it('calculates the December management ratios and strips local source identities',()=>{
 const s=totals();
 s.load.fact=46;s.fund=126;s.overtime.fact=13.36;s.road.fact=24.55;
 s.finance={complete:true,plan:{revenue:86640.27,cost:58967.68},fact:{revenue:105240.27,cost:52401.50}};
 s.peak={date:'2026-12-10',hours:6,name:'PRIVATE'};
 s.drivers=analysisDrivers({trips:[{id:'PRIVATE',accepted:true,parts:[{plan:{cost:12},fact:{cost:5}}]}],
  tasks:[{id:'unfinished',closed:false},{id:'PRIVATE',closed:true,plan:{work:7,parts:1},fact:{work:17,parts:3}}]});
 const result=snapshot(s);
 expect(result.ratios).toEqual({loadPct:36.5,overtimePct:29,travelPct:53.4,netChangePct:90.9,revenueContributionPct:73.9,costContributionPct:26.1});
 expect(result.drivers.map(d=>d.delta)).toEqual([-7,12]);
 expect(JSON.stringify(result)).not.toContain('PRIVATE');
 expect(()=>snapshot({...s,peak:{date:'2027-01-01',hours:1}})).toThrow();
});

it('uses an allowed model for both requests and rejects unknown names before billing',async()=>{
 const selected=[];
 const run=handler(config,async(url,opts)=>{
  if(url.endsWith('/user'))return Response.json({id:'verified'});
  if(url.endsWith('/stats_ai_access'))return Response.json({key});
  selected.push(JSON.parse(opts.body).model);
  return Response.json({},{status:429});
 });
 for(const extras of [{},{model:'gpt-5.5'},{model:'gpt-5.5',question:'Почему?'},{model:'gpt-5.4'},{model:'gpt-5.4-nano'}]){
  await run(send('analyze',totals(),extras));
 }
 for(const model of ['constructor','other',null]){
  expect((await run(send('analyze',totals(),{model}))).status).toBe(400);
 }
 expect(selected).toEqual(['gpt-5.4-mini','gpt-5.5','gpt-5.5','gpt-5.4','gpt-5.4-nano']);
});
