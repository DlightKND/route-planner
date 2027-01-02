import {analystPrompt} from './prompt.js';
import {cleanOperations,cleanField,cleanTree} from './details.js';
import {defaultModel} from './models.js';
import {ratios} from './ratios.js';
// Rebuild the model input from numbers and flags. Only the explicit follow-up question may contain user text.
const number = n => {
  if (n == null) return null;
  if (!Number.isFinite(n) || n < 0 || n > 1e12) throw Error();
  return n;
};
const day = d => {
  if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d) ||
      new Date(d).toISOString().slice(0,10) !== d) throw Error();
  return d;
};
const difference = (p,f,ready) => ready && p != null && f != null ? Math.round((f-p)*100)/100 : null;
function pair(row) {
  const plan = number(row.plan), fact = number(row.fact), pending = number(row.pending);
  const complete = row.complete === true && !pending && fact != null;
  return {plan,fact,pending,pendingWarranty:number(row.pendingWarranty),complete,delta:difference(plan,fact,complete)};
}
function bridge(finance){
  const keys=['workRevenue','materialRevenue','transportRevenue','labor','materials','transport'];
  if(finance.net.delta==null||keys.some(k=>finance[k].delta==null))return null;
  const result={};
  let cents=Math.round(finance.net.delta*100);
  for(const key of keys){
    const change=Math.round(finance[key].delta*100)*(key.endsWith('Revenue')?1:-1);
    result[key]=change/100;
    cents-=change;
  }
  return {...result,residual:cents/100};
}

export function snapshot(s) {
  if (day(s.from) > day(s.to)) throw Error();
  const load = pair(s.load), fund = number(s.fund), f = s.limited===true ? null : s.finance;
  const money = key => pair({plan:f.plan?.[key],fact:f.fact?.[key],complete:f.complete});
  const finance = f ? {
    currency:['грн','UAH','USD','EUR','₴','$','€'].includes(f.currency) ? f.currency : 'ден. ед.',
    complete:f.complete===true,tree:cleanTree(f.tree),
    workRevenue:money('work'),materialRevenue:money('parts'),transportRevenue:money('road'),
    revenue:money('revenue'),cost:money('cost'),labor:money('labor'),
    transport:money('travel_cost'),materials:money('parts_cost')
  } : null;
  if (finance) {
    const net = k => difference(finance.cost[k],finance.revenue[k],true);
    const plan = net('plan'), fact = net('fact');
    const margin=v=>{
      if(v==null)return null;
      if(!Number.isFinite(v))throw Error();
      return v;
    };
    finance.marginPct={plan:margin(f.plan?.margin),fact:finance.complete?margin(f.fact?.margin):null};
    finance.net = {plan,fact,delta:difference(plan,fact,f.complete === true)};
  }
  if(finance){
    finance.bridge=bridge(finance);
    const article=(income,cost)=>{
      const pct=side=>income[side]>0&&cost[side]!=null
        ?Math.round(1000*(income[side]-cost[side])/income[side])/10:null;
      return {plan:pct('plan'),fact:finance.complete?pct('fact'):null};
    };
    finance.marginByArticlePct={
      work:article(finance.workRevenue,finance.labor),
      materials:article(finance.materialRevenue,finance.materials),
      transport:article(finance.transportRevenue,finance.transport)
    };
  }
  const peak=s.peak?{date:day(s.peak.date),hours:number(s.peak.hours)}:null;
  if(peak&&(peak.date<s.from||peak.date>s.to))throw Error();
  const drivers=finance?(s.drivers||[]).slice(0,4).map(v=>({
    metric:v.trip===true?'transportCost':'taskRevenue',...pair({plan:v.plan,fact:v.fact,complete:true})
  })):[];
  const clean={
    operations:cleanOperations(s.operations),field:cleanField(s.field),
    efficiencyPct:load.complete&&load.plan>0&&load.fact>0?100*load.plan/load.fact:null,
    plannedAboveFund:fund!=null&&load.plan!=null?Math.max(0,load.plan-fund):null,
    peak,drivers,from:s.from,to:s.to,teamSize:number(s.teamSize),limited:s.limited===true,
    tasks:number(s.tasks),acceptedTasks:number(s.accepted),trips:number(s.trips),acceptedTrips:number(s.completed),
    load,fund,aboveFund:fund!=null && (load.complete || load.fact>fund) ? Math.max(0,difference(fund,load.fact,true)) : null,
    overtime:pair(s.overtime),warrantyLoad:s.warranty ? pair(s.warranty) : null,office:s.office ? pair(s.office) : null,
    norm:pair(s.norm),presence:pair(s.presence),road:pair(s.road),km:pair(s.km),trip:pair(s.trip),
    partialGpsTrips:number(s.partialGpsTrips),vehicleRoadHours:number(s.vehicleRoadHours),
    vehicleWaitOrOtherHours:number(s.vehicleWaitHours),finance
  };
  clean.ratios=ratios({...clean,finance:finance?{
    complete:f.complete===true,plan:{cost:finance.cost.plan,revenue:finance.revenue.plan},
    fact:{cost:finance.cost.fact,revenue:finance.revenue.fact}
  }:null});
  return clean;
}

export const fields = ['summary','connections','checks'];
const schema = {type:'object',additionalProperties:false,required:fields,
  properties:Object.fromEntries(fields.map(k=>[k,{type:'string'}]))};


export const protocol=3;
export const inputLimit=300000;
export const historyLimit=3;
export const answerLimit=32000;

// Keep the initial report and at most three recent exchanges. No provider conversation IDs.
export function withQuestion(stats,question,history){
  if(typeof question!=='string'||!question.trim()||question.length>350)throw Error();
  const input={...stats,question:question.trim()};
  if(history!=null){
    const valid=text=>typeof text==='string'&&text.length>0&&text.length<=answerLimit;
    if(!valid(history.report)||!Array.isArray(history.turns)||history.turns.length>historyLimit)throw Error();
    const turns=history.turns.map(({question,answer})=>{
      if(!valid(answer)||!valid(question)||question.length>350)throw Error();
      return {question,answer};
    });
    input.history={report:history.report,turns};
  }
  return input;
}

// Reasoning tokens count toward max_output_tokens: deeper analysis needs a larger budget,
// otherwise the model spends it on reasoning and returns no text.
export const outputTokens={low:8000,medium:16000,high:32000};

export function modelRequest(body,stats){
  const modern=body.version===protocol,effort=body.effort??'medium';
  return {
    model:body.model??defaultModel,store:false,reasoning:{effort},max_output_tokens:outputTokens[effort]??outputTokens.medium,
    instructions:analystPrompt(stats.question,modern),input:JSON.stringify(stats),
    text:{format:modern?{type:'text'}:{type:'json_schema',name:'period_analysis',strict:true,schema}}
  };
}
