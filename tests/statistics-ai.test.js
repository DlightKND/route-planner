import {describe,it,expect,vi,beforeEach,afterEach} from 'vitest';
import {handler,snapshot} from '../supabase/functions/stats-ai/handler.js';
import {financialTotals,periodTotals,requestAi,analysisCost,analysisCostLabel,usageCost,moneyLabel,savedRuns,rememberRun,
 analysisEstimate,analysisPriceLabel,analysisPriceText} from '../src/statistics-ai.js';
import {inputLimit,outputTokens,protocol} from '../supabase/functions/stats-ai/input.js';
import {analystPrompt} from '../supabase/functions/stats-ai/prompt.js';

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
// The function writes one line per call; keep the test output clean.
beforeEach(()=>{vi.spyOn(console,'log').mockImplementation(()=>{});});
afterEach(()=>{vi.restoreAllMocks();});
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

import {financeDetails,references} from '../src/statistics-details.js';
import {modelRequest} from '../supabase/functions/stats-ai/input.js';

it('loads unopened work, material and circle rows and joins them without original identifiers',async()=>{
 const id='PRIVATE',refs=references();
 const fin={tasks:[{id,closed:true,plan:{work:30,labor:10,parts:3,parts_cost:1}}],
  trips:[{id,accepted:true,parts:[{task_id:id,plan:{income:42,cost:21}}]}]};
 const views={
  fin_task_economics_view:{task_id:id,closed:true,plan_fact:{works:[{title:id,team:[id],
   plan:{labor_revenue:30,labor_cost:10},materials:[{title:id,unit:'кг',plan:{qty:2.125,sale:3,cost:1}}]}]}},
  fin_trip_view:{trip_id:id,circles:[{task_id:id,client_name:id,warranty:true,route_km:25,duration_hours:6}]},
  fin_trip_fact_view:{accepted:true,split:[{task_id:id,cost_total:20,fact_income:42}]}
 };
 const data=totals();
 data.finance.tree=await financeDetails({rpc:async name=>({data:views[name]})},fin,refs);
 const tree=snapshot(data).finance.tree;
 expect(tree.tasks[0].works[0].materials[0]).toEqual({unit:'кг',quantity:[2.125,null],values:[3,null,1,null]});
 expect(tree.trips[0].circles[0]).toMatchObject({task:tree.tasks[0].task,warranty:true,km:25,hours:6,values:[null,42,null,20]});
 expect(JSON.stringify(data)).not.toContain(id);
 const missing=await financeDetails({rpc:async()=>({error:id})},fin,refs);
 expect(missing.tasks[0].detailMissing).toBe(true);
 expect(missing.trips[0].parts[0].values).toEqual([42,null,21,null]);
});

it('preserves precision, sanitizes nested data and gives filtered cohorts no finances',()=>{
 const s=totals();
 s.field={speed:51.98765,notes:'PRIVATE'};
 s.operations={days:[{date:s.from,fact:null,who:'PRIVATE'}]};
 s.finance.tree={tasks:[{task:1,works:[{materials:[{unit:'PRIVATE'}]}]}]};
 expect(snapshot({...s,limited:true}).finance).toBeNull();
 const req=modelRequest({},snapshot(s));
 expect(req.input).not.toContain('PRIVATE');
 expect(JSON.parse(req.input).field.speed).toBe(51.98765);
 expect(req.instructions).toContain('DLIGHT');
 expect(req.instructions).not.toContain('100 слов');
 expect(()=>snapshot({...s,field:{speed:'PRIVATE'}})).toThrow();
});

it('rejects excessive input explicitly before invoking any paid service',async()=>{
 const data=totals();
 data.operations={days:Array(9000).fill({date:data.from,plan:1,fact:2})};
 const response=await handler(config,()=>{throw Error()})(send('analyze',data));
 expect(response.status).toBe(413);
 expect(await response.json()).toEqual({code:'large'});
});

import {Window} from 'happy-dom';
import {openAnalysis} from '../src/statistics-ai.js';

it('shows the actual provider body before billing and reuses depth for follow-ups',async()=>{
 const browser=new Window();
 vi.stubGlobal('window',browser);
 vi.stubGlobal('document',browser.document);
 try{
  const sent=[];
  const run=handler(config,async(url,opts)=>{
   if(url.endsWith('/user'))return Response.json({id:'verified'});
   if(url.endsWith('/stats_ai_access'))return Response.json({configured:true,key});
   sent.push(JSON.parse(opts.body));
   return Response.json({status:'completed',output:[{content:[{type:'output_text',
    text:sent.length===1?'## Главный вывод\n**20 грн**\n- строка\n<img src=x onerror=alert(1)>':'Ответ по вопросу'}]}]});
  });
  const db={functions:{invoke:async(_, {body})=>({data:await (await run(send(body.action,body.stats,body))).json()})}};
  const sidebar=document.createElement('section');
  document.body.append(sidebar);
  const data=totals();
  data.finance.plan.margin=-8;
  await openAnalysis(sidebar,db,data);
  expect(document.querySelector('dialog')).toBeNull();
  const depth=sidebar.querySelectorAll('select')[1];
  depth.value='high';
  depth.dispatchEvent(new browser.Event('change'));
  const preview=JSON.parse(sidebar.querySelector('[readonly]').value);
  const view=sidebar.querySelector('details select');
  view.value='prompt';view.onchange();
  expect(sidebar.querySelector('[readonly]').value).toBe(preview.instructions);
  view.value='data';view.onchange();
  expect(JSON.parse(sidebar.querySelector('[readonly]').value)).toEqual(JSON.parse(preview.input));
  expect(sent).toHaveLength(0);
  expect(preview.reasoning.effort).toBe('high');
  expect(JSON.parse(preview.input).finance.marginPct.plan).toBe(-8);
  await sidebar.querySelector('.stats-ai > button').onclick();
  expect(sent[0]).toEqual(preview);
  expect(preview.text.format.type).toBe('text');
  expect(sidebar.querySelector('.ai-report h3').textContent).toBe('Главный вывод');
  expect(sidebar.querySelector('.ai-report strong').textContent).toBe('20 грн');
  expect(sidebar.querySelector('.ai-report li').textContent).toBe('строка');
  expect(sidebar.querySelector('.ai-report img')).toBeNull();
  const question=sidebar.querySelector('textarea:not([readonly])');
  question.value='Почему?';
  await question.parentElement.nextElementSibling.nextElementSibling.onclick();
  expect(JSON.parse(sent[1].input).question).toBe('Почему?');
  expect(sent[1].reasoning.effort).toBe('high');
  expect(sent[1].instructions).not.toContain('## Главный вывод');
  expect(JSON.parse(sent[1].input).history.report).toContain('20 грн');
  for(let i=1;i<=4;i++){
   question.value='Подробнее '+i;
   await question.parentElement.nextElementSibling.nextElementSibling.onclick();
  }
  const history=JSON.parse(sent[5].input).history;
  expect(history.turns.map(t=>t.question)).toEqual(['Подробнее 1','Подробнее 2','Подробнее 3']);
  expect(sidebar.querySelectorAll('.ai-question')).toHaveLength(5);
 }finally{vi.unstubAllGlobals();await browser.happyDOM.close();}
});

it('explains the result using signed contributions in cents with a reconciliation residual',()=>{
 const s=totals();
 s.finance.plan={work:400,parts:300,road:100,labor:200,parts_cost:200,travel_cost:100,revenue:800,cost:500};
 s.finance.fact={work:450.25,parts:260,road:90,labor:225.50,parts_cost:140,travel_cost:80,revenue:800.25,cost:445.50};
 const f=snapshot(s).finance;
 expect(f.bridge).toEqual({workRevenue:50.25,materialRevenue:-40,transportRevenue:-10,labor:-25.5,materials:60,transport:20,residual:0});
 expect(f.net.delta).toBe(54.75);
 expect(f.marginByArticlePct.work).toEqual({plan:50,fact:49.9});
 s.finance.fact.revenue+=1;
 expect(snapshot(s).finance.bridge.residual).toBe(1);
 s.finance.complete=false;
 expect(snapshot(s).finance.bridge).toBeNull();
 expect(snapshot(s).finance.marginByArticlePct.work.fact).toBeNull();
});

it('rejects malformed history before external calls and keeps the legacy response contract',async()=>{
 const run=handler(config,async()=>{throw Error()});
 const res=await run(send('analyze',totals(),{version:3,question:'Вопрос',history:{report:'обзор',turns:[{}]}}));
 expect(res.status).toBe(400);
 const legacy=modelRequest({},snapshot(totals()));
 expect(legacy.text.format.type).toBe('json_schema');
 expect(legacy.instructions).not.toContain('## Главный вывод');
});

it('gives deeper analysis a larger answer budget and says when it did not fit or took too long',async()=>{
 expect([undefined,'low','medium','high'].map(effort=>modelRequest({effort},snapshot(totals())).max_output_tokens)).toEqual([16000,8000,16000,32000]);
 let reply;
 const run=handler(config,async url=>{
  if(url.endsWith('/user'))return Response.json({id:'verified'});
  if(url.endsWith('/stats_ai_access'))return Response.json({key});
  return reply();
 });
 reply=()=>Response.json({status:'incomplete',incomplete_details:{reason:'max_output_tokens'},output:[{type:'reasoning'}]});
 expect(await (await run(send('analyze',totals(),{effort:'high'}))).json()).toEqual({code:'long'});
 reply=()=>{const e=new Error('slow');e.name='TimeoutError';throw e;};
 expect(await (await run(send('analyze',totals()))).json()).toEqual({code:'timeout'});
 reply=()=>Response.json({status:'incomplete',incomplete_details:{reason:'content_filter'}});
 expect(await (await run(send('analyze',totals()))).json()).toEqual({code:'provider'});
 const message=async code=>(await requestAi({functions:{invoke:async()=>({data:{code}})}},{action:'analyze'})).message;
 expect(await message('long')).toContain('не уместился');
 expect(await message('timeout')).toContain('2 минуты');
});

describe('analysis price',()=>{
 it('bounds the paid request from above: the largest input and the whole answer budget of the depth',()=>{
  const prompt=analystPrompt(undefined,true).length;
  expect(analysisCost('gpt-5.4-mini','medium')).toBeCloseTo(((prompt+inputLimit)/2.5*0.75+outputTokens.medium*4.5)/1e6,9);
  expect(analysisCostLabel('gpt-5.4-mini','medium')).toBe('до 0,17\u00a0$');
  expect(analysisCostLabel('gpt-5.4-mini','medium',40000)).toBe('до 0,09\u00a0$');
  expect(analysisCost('gpt-5.5','high')).toBeGreaterThan(analysisCost('gpt-5.4','high'));
  expect(analysisCost('gpt-5.4-nano','low')).toBeLessThan(analysisCost('gpt-5.4-mini','low'));
  expect(analysisCost('unknown','medium')).toBe(analysisCost('gpt-5.4-mini','medium'));
 });
});

describe('usage and function log',()=>{
 const openai=reply=>async url=>{
  if(url.endsWith('/user'))return Response.json({id:'verified'});
  if(url.endsWith('/stats_ai_access'))return Response.json({key});
  return reply();
 };
 const billed={input_tokens:21000,input_tokens_details:{cached_tokens:3000},output_tokens:5200,output_tokens_details:{reasoning_tokens:4100}};
 it('returns billed tokens with the answer and logs one line without the key, question or data',async()=>{
  const lines=[];
  const run=handler(config,openai(()=>Response.json({status:'completed',usage:billed,
   output:[{content:[{type:'output_text',text:'## Главный вывод\nТекст'}]}]})),line=>lines.push(JSON.parse(line)));
  const res=await run(send('analyze',{...totals(),notes:'PRIVATE'},{version:protocol,model:'gpt-5.4',effort:'high',
   question:'Почему PRIVATE?',history:{report:'обзор',turns:[]}}));
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({answer:'## Главный вывод\nТекст',usage:{input:21000,cached:3000,output:5200,reasoning:4100}});
  expect(lines).toHaveLength(1);
  expect(lines[0]).toMatchObject({fn:'stats-ai',action:'analyze',status:200,code:null,model:'gpt-5.4',effort:'high',question:true,
   usage:{input:21000,cached:3000,output:5200,reasoning:4100}});
  expect(lines[0].chars).toBeGreaterThan(0);expect(lines[0].ms).toBeGreaterThanOrEqual(0);
  expect(JSON.stringify(lines)).not.toContain('PRIVATE');expect(JSON.stringify(lines)).not.toContain(key);
 });
 it('sends errors with HTTP statuses and keeps the billed tokens of a cut answer',async()=>{
  const lines=[];let access={key},reply;
  const run=handler(config,async url=>{
   if(url.endsWith('/user'))return Response.json({id:'verified'});
   if(url.endsWith('/stats_ai_access'))return Response.json(access);
   return reply();
  },line=>lines.push(JSON.parse(line)));
  const call=async(extras={})=>{const res=await run(send('analyze',totals(),{version:protocol,...extras}));return [res.status,await res.json()];};
  access={code:'slow'};expect(await call()).toEqual([429,{code:'slow'}]);
  access={code:'missing'};expect(await call()).toEqual([409,{code:'missing'}]);
  access={key};
  reply=()=>Response.json({},{status:429});expect(await call()).toEqual([429,{code:'quota'}]);
  reply=()=>Response.json({status:'incomplete',incomplete_details:{reason:'max_output_tokens'},usage:{...billed,output_tokens:32000}});
  expect(await call({effort:'high'})).toEqual([422,{code:'long',usage:{input:21000,cached:3000,output:32000,reasoning:4100}}]);
  reply=()=>{const e=new Error('slow');e.name='TimeoutError';throw e;};expect(await call()).toEqual([504,{code:'timeout'}]);
  reply=()=>Response.json({status:'failed'});expect(await call()).toEqual([502,{code:'provider'}]);
  const bad=await run(send('analyze',{...totals(),from:'2026-02-30'}));expect(bad.status).toBe(400);
  expect(lines.map(l=>[l.status,l.code])).toEqual([[429,'slow'],[409,'missing'],[429,'quota'],[422,'long'],[504,'timeout'],[502,'provider'],[400,'invalid']]);
  expect(lines[2].upstream).toBe(429);expect(lines[5].state).toBe('failed');
  expect(lines[3]).toMatchObject({model:'gpt-5.4-mini',effort:'high',question:false,usage:{output:32000}});
  expect(lines[6].model).toBeNull();
  const status=await run(send('status',null,{version:protocol}));
  expect(status.status).toBe(200);expect(lines.at(-1)).toMatchObject({action:'status',model:null,code:null});
 });
});

describe('actual analysis price',()=>{
 it('prices billed tokens with the cached rate',()=>{
  expect(usageCost('gpt-5.4-mini',{input:20000,cached:4000,output:6000})).toBeCloseTo((16000*0.75+4000*0.075+6000*4.5)/1e6,12);
  expect(usageCost('gpt-5.5',{input:1000,cached:5000,output:0})).toBeCloseTo(1000*0.5/1e6,12);
  expect(usageCost('gpt-5.4-mini',null)).toBeNull();
  expect(moneyLabel(0.0412)).toBe('0,04\u00a0$');expect(moneyLabel(0.004)).toBe('меньше 0,01\u00a0$');
 });
 it('remembers runs on the device and estimates «около» from them, never above the ceiling',()=>{
  const store=new Map();
  globalThis.window={localStorage:{getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v)}};
  try{
   expect(savedRuns('u')).toEqual([]);
   expect(analysisPriceLabel('gpt-5.4-mini','medium',[],40000)).toBe('до 0,09\u00a0$');
   expect(analysisPriceText('gpt-5.4-mini','medium',[],40000)).toBe('Запрос платный: до 0,09\u00a0$ при этой модели и глубине.');
   rememberRun('u','gpt-5.4-mini','medium',40000,{input:20000,cached:0,output:6000,reasoning:5000});
   rememberRun('u','gpt-5.4-mini','medium',40000,undefined);
   rememberRun('u','other','medium',40000,{input:1,output:1});
   const runs=savedRuns('u');
   expect(runs).toHaveLength(1);expect(runs[0]).toMatchObject({model:'gpt-5.4-mini',effort:'medium',input:20000,output:6000});
   expect(analysisEstimate('gpt-5.4-mini','medium',runs,40000)).toBeCloseTo(0.042,9);
   expect(analysisEstimate('gpt-5.4-mini','medium',runs,80000)).toBeGreaterThan(0.042);
   expect(analysisEstimate('gpt-5.4-mini','high',runs,40000)).toBeNull();
   expect(analysisPriceText('gpt-5.4-mini','medium',runs,40000)).toBe('Запрос платный: около 0,04\u00a0$ по прошлым разборам, не больше 0,09\u00a0$.');
   expect(analysisPriceLabel('gpt-5.4-mini','medium',runs)).toBe('около 0,04\u00a0$');
   const huge=[{...runs[0],output:1e7}];
   expect(analysisEstimate('gpt-5.4-mini','medium',huge,40000)).toBe(analysisCost('gpt-5.4-mini','medium',40000));
   for(let i=0;i<25;i++)rememberRun('u','gpt-5.4-nano','low',1000+i,{input:500,output:900});
   expect(savedRuns('u')).toHaveLength(20);
   store.set('stats-ai-runs:u','{bad');expect(savedRuns('u')).toEqual([]);
  }finally{delete globalThis.window;}
 });
 it('reads the code and billed tokens of a failed paid request',async()=>{
  const context=new Response(JSON.stringify({code:'long',usage:{input:1,output:2}}),{status:422});
  const result=await requestAi({functions:{invoke:async()=>({data:null,error:{context}})}},{action:'analyze'});
  expect(result).toMatchObject({code:'long',usage:{input:1,output:2}});
  expect(result.message).toContain('не уместился');
  expect(await requestAi({functions:{invoke:async()=>({data:null,error:{}})}},{action:'status'})).toMatchObject({code:'service'});
 });
});
