import {renderReport} from './statistics-report.js';
import {financeDetails} from './statistics-details.js';
import {snapshot,modelRequest,inputLimit,protocol,historyLimit,withQuestion,outputTokens} from '../supabase/functions/stats-ai/input.js';
import {analystPrompt} from '../supabase/functions/stats-ai/prompt.js';
import {models,defaultModel,allowedModel} from '../supabase/functions/stats-ai/models.js';
import {ratios} from '../supabase/functions/stats-ai/ratios.js';
import {plannerHasTaskFilter} from './core/planner-workspace.js';

import {orderCode,tripCode} from './entity-codes.js';
const errors={
 auth:'Войдите в приложение заново.',forbidden:'Нужны права администратора.',
 missing:'Сначала добавьте ключ OpenAI в настройках.',
 key:'Проверьте ключ OpenAI в настройках. Нужен действующий API-ключ вида sk-…',
 slow:'Между запросами должно пройти 20 секунд.',
 access:'Проверьте доступ проекта OpenAI к выбранной модели.',
 quota:'OpenAI ограничил запросы. Проверьте баланс и лимиты API.',
 provider:'OpenAI не завершил разбор. Попробуйте позже.',
 long:'Разбор не уместился в лимит ответа. Выберите глубину ниже или сократите период.',
 timeout:'OpenAI не ответил за 2 минуты. Выберите глубину ниже или повторите позже.',
 large:'Данные не помещаются в один запрос. Сократите период или выберите меньше инженеров.',
 invalid:'Не удалось подготовить показатели. Обновите статистику.',
 service:'Сервис ИИ недоступен. Проверьте подключение и попробуйте позже.'
};

export async function requestAi(db,body){
 try{
  const {data,error}=await db.functions.invoke('stats-ai',{body});
  // Ошибки приходят кодами 4xx/5xx; оплаченная, но неудачная попытка несёт расход токенов.
  const failed=error?await error.context?.json?.():data;
  const code=error?failed?.code||'service':data?.code;
  if(!code&&data)return data;
  return {code,message:errors[code]||errors.service,...(failed?.usage?{usage:failed.usage}:{})};
 }catch{return {code:'service',message:errors.service};}
}

export const modelNames=models;
// Модель по умолчанию на этом устройстве (Настройки → ИИ), иначе стандартная.
export function savedModel(userId){
 let saved;
 try{saved=window.localStorage.getItem('stats-ai-model:'+userId);}catch{}
 return allowedModel(saved)?saved:defaultModel;
}
// Цены OpenAI за 1 млн токенов, стандартный тариф: openai.com/api/pricing, декабрь 2026.
// Вход, выход вместе с рассуждениями, вход из кэша.
const prices={'gpt-5.4-mini':[0.75,4.5,0.075],'gpt-5.4-nano':[0.2,1.25,0.02],'gpt-5.4':[2.5,15,0.25],'gpt-5.5':[5,30,0.5]};
let promptChars=0;
const prompt=()=>promptChars||=analystPrompt(undefined,true).length;
// Верхняя граница цены запроса. Промпт и данные — не меньше 2,5 знака на токен; ответ
// вместе с рассуждениями — весь бюджет выбранной глубины. Без объёма данных берётся
// наибольший допустимый запрос: так граница верна для любого периода.
export function analysisCost(model,effort,dataChars=inputLimit){
 const [input,output]=prices[model]||prices[defaultModel];
 return ((prompt()+dataChars)/2.5*input+(outputTokens[effort]??outputTokens.medium)*output)/1e6;
}
const dollars=(value,round=Math.round)=>(round(value*100)/100).toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2})+'\u00a0$';
const ceiling=(model,effort,dataChars)=>dollars(analysisCost(model,effort,dataChars),Math.ceil);
export const analysisCostLabel=(model,effort,dataChars)=>'до '+ceiling(model,effort,dataChars);
export const moneyLabel=value=>value<0.005?'меньше 0,01\u00a0$':dollars(value);
// Цена выполненного запроса по токенам, которые вернул сервер.
export function usageCost(model,usage){
 if(!usage)return null;
 const [input,output,cachedPrice]=prices[model]||prices[defaultModel];
 const tokens=v=>Number.isFinite(v)&&v>0?v:0,cached=Math.min(tokens(usage.cached),tokens(usage.input));
 return ((tokens(usage.input)-cached)*input+cached*cachedPrice+tokens(usage.output)*output)/1e6;
}
// Последние разборы на этом устройстве: модель, глубина, знаков на входе и токены.
// Ни данных, ни текста ответа здесь нет.
const runsKey=userId=>'stats-ai-runs:'+userId,runLimit=20;
const validRun=r=>r&&allowedModel(r.model)&&outputTokens[r.effort]&&
 [r.chars,r.input,r.output].every(v=>Number.isFinite(v)&&v>0)&&(r.cached==null||Number.isFinite(r.cached));
export function savedRuns(userId){
 try{
  const runs=JSON.parse(window.localStorage.getItem(runsKey(userId))||'[]');
  return Array.isArray(runs)?runs.filter(validRun).slice(-runLimit):[];
 }catch{return [];}
}
export function rememberRun(userId,model,effort,dataChars,usage){
 const run={model,effort,chars:prompt()+dataChars,input:usage?.input,cached:usage?.cached||0,output:usage?.output};
 if(!validRun(run))return;
 try{window.localStorage.setItem(runsKey(userId),JSON.stringify([...savedRuns(userId),run].slice(-runLimit)));}catch{}
}
const median=values=>{const v=[...values].sort((a,b)=>a-b),m=v.length>>1;return v.length%2?v[m]:(v[m-1]+v[m])/2;};
// Ожидаемая цена по прошлым разборам той же модели и глубины. Токенов на знак входа —
// по всем разборам, длина ответа — медиана этой пары; не выше верхней границы.
// Без объёма данных (карточка обзора) — медиана прошлых цен этой пары.
export function analysisEstimate(model,effort,runs,dataChars){
 const same=runs.filter(r=>r.model===model&&r.effort===effort);
 if(!same.length)return null;
 if(dataChars==null)return median(same.map(r=>usageCost(r.model,r)));
 const perChar=runs.reduce((s,r)=>s+r.input,0)/runs.reduce((s,r)=>s+r.chars,0);
 const [input,output]=prices[model]||prices[defaultModel];
 const estimate=((prompt()+dataChars)*perChar*input+median(same.map(r=>r.output))*output)/1e6;
 return Math.min(estimate,analysisCost(model,effort,dataChars));
}
const about=value=>value<0.005?'меньше 0,01\u00a0$':'около '+dollars(value);
export function analysisPriceLabel(model,effort,runs,dataChars){
 const estimate=analysisEstimate(model,effort,runs,dataChars);
 return estimate==null?analysisCostLabel(model,effort,dataChars):about(estimate);
}
// Строка цены перед запросом: оценка по прошлым разборам и верхняя граница.
export function analysisPriceText(model,effort,runs,dataChars){
 const estimate=analysisEstimate(model,effort,runs,dataChars);
 return 'Запрос платный: '+(estimate==null?analysisCostLabel(model,effort,dataChars)+' при этой модели и глубине.':
  about(estimate)+' по прошлым разборам, не больше '+ceiling(model,effort,dataChars)+'.');
}
const number=v=>(v||0).toLocaleString('ru-RU');
const usageTitle=usage=>'Вход '+number(usage.input)+' токенов'+(usage.cached?', из кэша '+number(usage.cached):'')+
 ' · ответ '+number(usage.output)+(usage.reasoning?', из них рассуждения '+number(usage.reasoning):'');
const paidNote=(model,result)=>result.usage?' Попытка оплачена: '+moneyLabel(usageCost(model,result.usage))+'.':'';

function modelPicker(userId,saveDefault){
 const key='stats-ai-model:'+userId;
 const label=document.createElement('label'),select=document.createElement('select');
 label.className='field';
 label.textContent=saveDefault?'Модель по умолчанию на этом устройстве':'Модель для этого разбора';
 for(const [id,name] of Object.entries(models)){
  const option=document.createElement('option');
  option.value=id;option.textContent=name;select.append(option);
 }
 select.value=savedModel(userId);
 const note=document.createElement('small');
 function describe(){
  note.textContent=({
   'gpt-5.4-mini':'Стандартный вариант',
   'gpt-5.4-nano':'Самый экономный вариант',
   'gpt-5.4':'Стоимость токенов примерно в 3,3 раза выше mini',
   'gpt-5.5':'Стоимость токенов примерно в 6,7 раза выше mini'
  })[select.value];
 }
 select.onchange=()=>{
  describe();
  if(saveDefault)try{window.localStorage.setItem(key,select.value);}catch{note.textContent='Не удалось сохранить выбор на устройстве.';}
 };
 describe();label.append(select,note);return {label,select};
}

export function setupAiSettings(root,getDb,confirmDelete,getUser){
 const input=root.querySelector('input'),save=root.querySelector('[data-save]'),remove=root.querySelector('[data-delete]'),status=root.querySelector('[role=status]');
 let version=0,configured=false;
 function buttons(busy){
  save.disabled=busy||!input.value.trim();
  save.textContent=configured?'Заменить ключ':'Сохранить ключ';
  remove.hidden=!configured;remove.disabled=busy;
 }
 async function run(action){
  const id=++version;
  const body=action==='save'?{action,key:input.value.trim()}:{action};
  input.value='';input.disabled=true;buttons(true);
  status.textContent=action==='status'?'Проверяем настройки…':'Сохраняем…';
  const result=await requestAi(getDb(),body);
  if(id!==version)return;
  if(!result.message)configured=result.configured;
  status.textContent=result.message||(configured?'Ключ сохранён':action==='delete'?'Ключ удалён':'Ключ не добавлен');
  input.disabled=false;buttons(false);
 }
 input.oninput=()=>buttons(input.disabled);
 save.onclick=()=>run('save');
 remove.onclick=async()=>{
  const id=version;
  if(await confirmDelete()&&id===version)return run('delete');
 };
 return visible=>{
  ++version;input.value='';configured=false;status.textContent='';buttons(false);
  root.querySelector('.ai-model')?.remove();
  if(visible){
   const {label}=modelPicker(getUser(),true);label.classList.add('ai-model');
   input.closest('label').before(label);
   void run('status');
  }
 };
}

// Same measured values as the charts. Exclude all labels, sources, names and identifiers.
export function periodTotals(state,people,{load,metrics},m,road,actualOver=new Map()){
 const [peak]=[...actualOver].filter(([date,h])=>date>=state.from&&date<=state.to&&h>0).sort((a,b)=>b[1]-a[1]);
 const pair=v=>({plan:v.plan??null,fact:v.fact??null,pending:v.pending?.total??0,pendingWarranty:v.pending?.war??null,complete:!!v.complete});
 return {
  peak:peak?{date:peak[0],hours:peak[1]}:null,from:state.from,to:state.to,limited:plannerHasTaskFilter(state),teamSize:people.length,
  tasks:m.tasks,accepted:m.accepted,trips:m.trips,completed:m.completed,
  load:pair(load),fund:load.cap,overtime:pair({plan:load.overPlan,fact:load.overFact?.total,complete:load.complete}),
  warranty:load.war?pair({...load.war,fact:load.fact==null?null:load.war.fact,complete:load.complete}):null,
  office:load.office?pair({plan:load.office.plan,fact:load.fact==null?null:load.office.fact,pending:{total:load.pending?.office??0},complete:load.complete}):null,
  ...Object.fromEntries(metrics.map(v=>[v.key,pair(v)])),
  partialGpsTrips:road.unknown+(road.partial||0),vehicleRoadHours:m.roadDuration??null,vehicleWaitHours:m.tripWaitDuration??null
 };
}

export function financialTotals(fin,currency){
 if(!fin)return null;
 const amounts=v=>v?Object.fromEntries(['margin','revenue','work','parts','road','cost','labor','travel_cost','parts_cost'].map(k=>[k,v[k]==null?null:Number(v[k])])):null;
 return {plan:amounts(fin.plan),fact:amounts(fin.fact),complete:!!fin.complete,currency};
}

export function analysisDrivers(fin){
 const top=list=>list.filter(r=>r.id&&Number.isFinite(r.plan)&&Number.isFinite(r.fact)&&Math.abs(r.fact-r.plan)>=0.01)
  .sort((a,b)=>Math.abs(b.fact-b.plan)-Math.abs(a.fact-a.plan)).slice(0,2);
 const amount=value=>value==null?NaN:Number(value);
 const work=v=>amount(v?.work)+amount(v?.parts);
 const travel=(t,k)=>t.parts.reduce((n,r)=>n+amount(r[k]?.cost),0);
 return [
  ...top((fin.trips||[]).filter(t=>t.accepted&&t.parts?.length).map(t=>({
   id:t.id,number:t.number,trip:true,plan:travel(t,'plan'),fact:travel(t,'fact')}))),
  ...top((fin.tasks||[]).filter(t=>t.closed).map(t=>({
   id:t.id,number:t.number,trip:false,plan:work(t.plan),fact:work(t.fact)})))
 ];
}

function showEvidence(root,stats,sources,open){
 const add=(tag,text)=>{
  const el=document.createElement(tag);el.textContent=text;root.append(el);return el;
 };
 if(!sources.length){
 const fmt=n=>n.toLocaleString('ru-RU',{maximumFractionDigits:1});
 const r=ratios(stats);
 const row=add('div','');row.className='ai-ratios';
 for(const [label,n] of [['Фонд',r.loadPct],['Сверхурочные',r.overtimePct],['Дорога',r.travelPct]]){
  if(n==null)continue;
  const item=document.createElement('span'),value=document.createElement('strong');
  value.textContent=fmt(n)+'%';item.append(value,label);row.append(item);
 }
 if(row.childElementCount)add('small',(stats.load.complete?'':'По измеренной части. ')+'Загрузка от фонда, сверхурочные и дорога от загрузки.');
 if(stats.peak)add('p','Пик сверхурочных · '+stats.peak.date.split('-').reverse().join('.')+' · '+fmt(stats.peak.hours)+' чел.-ч');
 }
 if(sources.length)add('strong','Крупнейшие отклонения от плана');
 sources.forEach(v=>{
  const label=v.trip?'Выезд':'Задание',metric=v.trip?'транспорт':'выручка';
  const diff=v.fact-v.plan;
  const button=add('button',label+' '+(v.trip?tripCode(v):orderCode(v))+' · '+metric+' '+(diff>0?'+':'')+
    diff.toLocaleString('ru-RU',{maximumFractionDigits:2})+' '+stats.finance.currency+' →');
  // Номер записи длинный: строка переносится, а не раздвигает панель разбора.
  button.type='button';button.className='btn ghost ai-source';button.onclick=()=>open(v);
 });
}

function requestPreview(options,input,title){
 const preview=document.createElement('details');
 preview.innerHTML='<summary></summary><select aria-label="Показать часть запроса"><option value="all">Весь запрос</option><option value="prompt">Системный промпт</option><option value="data">Данные для анализа</option></select><textarea readonly rows="12" aria-label="Запрос к модели"></textarea><button class="btn ghost" type="button">Скопировать запрос</button>';
 preview.querySelector('summary').textContent=title;
 const area=preview.querySelector('textarea'),copy=preview.querySelector('button');
 const view=preview.querySelector('select');
 let request;
 const display=()=>{
  if(!request)return;
  const part=view.value;
  area.value=part==='prompt'?request.instructions:part==='data'?JSON.stringify(JSON.parse(request.input),null,2):JSON.stringify(request,null,2);
  area.scrollTop=0;
  copy.textContent=part==='prompt'?'Скопировать промпт':part==='data'?'Скопировать данные':'Скопировать запрос';
 };
 view.onchange=display;
 const update=(settings,stats)=>{
  request=modelRequest({...settings,version:protocol},stats);
  display();
 };
 if(input)update(options,input);
 copy.onclick=async()=>{
  try{await navigator.clipboard.writeText(area.value);copy.textContent='Скопировано';}
  catch{area.focus();area.select();copy.textContent='Выделено для копирования';}
 };
 return {preview,update};
}

function followUp(root,db,stats,model,effort,report,clean,spend=()=>{}){
 const label=document.createElement('label'),input=document.createElement('textarea'),send=document.createElement('button');
 label.className='field';label.textContent='Уточнить по этому периоду';
 input.maxLength=350;input.rows=2;input.placeholder='Например, что сильнее повлияло на результат?';
 label.append(input);
 const note=document.createElement('small'),status=document.createElement('div'),thread=document.createElement('div');
 thread.className='ai-thread';
 const turns=[],settings={model,effort,version:protocol};
 const {preview,update}=requestPreview(settings,null,'Запрос с уточнением');
 preview.hidden=true;
 note.textContent='Платный запрос с теми же данными, обзором и последними тремя уточнениями. Не вводите имена и адреса.';
 send.textContent='Спросить';send.type='button';send.className='btn';send.disabled=true;
 status.setAttribute('role','status');
 const prepare=()=>{
  const question=input.value.trim();
  const history={report,turns:turns.slice(-historyLimit)};
  return {question,history,payload:withQuestion(clean,question,history)};
 };
 input.oninput=()=>{
  send.disabled=!input.value.trim();
  preview.hidden=send.disabled;
  if(!send.disabled&&preview.open)update(settings,prepare().payload);
 };
 preview.addEventListener('toggle',()=>{if(preview.open&&input.value.trim())update(settings,prepare().payload);});
 send.onclick=async()=>{
  if(input.disabled||!input.value.trim())return;
  const {question,history,payload}=prepare();
  if(JSON.stringify(payload).length>inputLimit){status.textContent=errors.large;return;}
  send.disabled=input.disabled=true;
  status.textContent='Готовим ответ…';
  const result=await requestAi(db,{action:'analyze',stats,...settings,question,history});
  input.disabled=false;
  const price=usageCost(model,result.usage);
  if(price!=null)spend(price);
  if(typeof result.answer!=='string'||!result.answer.trim()){
   status.textContent=(result.message||errors.provider)+paidNote(model,result);
   send.disabled=false;
   return;
  }
  turns.push({question,answer:result.answer});
  if(turns.length>historyLimit)turns.shift();
  const q=document.createElement('p'),answer=document.createElement('div');
  q.className='ai-question';q.textContent=question;
  renderReport(answer,result.answer);
  thread.append(q,answer);
  status.textContent=price==null?'':'Ответ стоил '+moneyLabel(price)+'.';
  input.value='';preview.open=false;preview.hidden=true;
  const pane=root.closest('.pw-context-body');
  if(pane)pane.scrollTop+=q.getBoundingClientRect().top-pane.getBoundingClientRect().top-16;
 };
 root.append(thread,label,note,send,preview,status);
}

export async function openAnalysis(root,db,stats,sources=[],open=()=>{},userId,fin,refs,active=()=>true,options={}){
 stats={...stats,drivers:sources.map(({trip,plan,fact})=>({trip,plan,fact}))};
 root.classList.add('stats-ai');
 root.innerHTML=`
   <strong data-period></strong>
   <p data-includes></p>
   <div role="status" aria-live="polite">Проверяем настройки…</div>
   <button type="button" class="btn primary amber" hidden>Получить разбор</button>
  `;
 const status=root.querySelector('[role=status]'),action=root.querySelector('button');
 const date=d=>d.split('-').reverse().join('.');
 const dates=date(stats.from)+' — '+date(stats.to);
 const team='Инженеров\u00a0'+stats.teamSize;
 root.querySelector('[data-period]').textContent=dates+' · '+team;
 const scope=stats.finance?' и финансы':stats.limited?'. Финансы исключены из-за фильтра заданий':'. Финансы недоступны';
 root.querySelector('[data-includes]').textContent='Загрузка, работы, дорога, пробег, длительность выездов'+scope+'.';
 if(!stats.tasks&&!stats.trips&&!stats.load.plan&&stats.load.fact==null&&!stats.finance?.plan?.revenue){
  status.textContent='Нет данных для разбора. Выберите другой период или измените фильтры.';return;
 }
 function failure(result,model){
  status.textContent=(result.message||errors.missing)+(model?paidNote(model,result):'');
  if(!result.message||['key','missing'].includes(result.code)){
   action.hidden=false;action.textContent='Настроить ключ';
   action.onclick=()=>{window.location.hash='#/settings/ai';};
  }else if(!action.onclick){
   action.hidden=false;action.textContent='Повторить';action.dataset.pw='stats-ai-new';action.onclick=null;
  }
 }
 const check=await requestAi(db,{action:'status',version:protocol});
 if(!active())return;
 if(!check.configured)return failure(check);
 if(check.version!==protocol){status.textContent='Для полного разбора требуется обновить серверную функцию stats-ai.';return;}
 let input;
 try{
  if(stats.finance&&fin){
   status.textContent='Загружаем работы, материалы и круги выездов…';
   stats.finance.tree=await financeDetails(db,fin,refs,active);
   if(!active())return;
  }
  input=snapshot(stats);
 }catch{status.textContent=errors.invalid;return;}
 const missing=[...(input.finance?.tree?.tasks||[]),...(input.finance?.tree?.trips||[])].filter(r=>r.detailMissing).length;
 const size=JSON.stringify(input).length;
 if(size>inputLimit){status.textContent=errors.large;return;}
 status.textContent=(missing?'Недоступно расшифровок: '+missing+'. ':'')+
  'В OpenAI уйдут показатели по дням, инженерам, заданиям и выездам'+(input.finance?' с финансовой детализацией':'')+
  ' без имён, адресов и номеров документов. Объём данных — '+size.toLocaleString('ru-RU')+' знаков.';
 const {label,select}=modelPicker(userId,false);
 const depth=document.createElement('label');
 depth.className='field';
 depth.innerHTML='Глубина анализа<select><option value="low">Быстрый</option><option value="medium" selected>Средний</option><option value="high">Глубокий</option></select>';
 const effortPicker=depth.querySelector('select');
 const settings=()=>({model:select.value,effort:effortPicker.value});
 const {preview,update}=requestPreview(settings(),input,'Данные для ИИ и промпт');
 const cost=document.createElement('p');cost.className='ai-cost';
 const runs=savedRuns(userId);
 const price=()=>{cost.textContent=analysisPriceText(select.value,effortPicker.value,runs,size);};
 for(const picker of [select,effortPicker])picker.addEventListener('change',()=>{update(settings(),input);price();});
 price();
 status.before(label,depth,cost,preview);
 action.hidden=false;
 action.onclick=async()=>{
  const model=select.value,effort=effortPicker.value;
  effortPicker.disabled=true;
  select.disabled=true;action.hidden=true;
  status.textContent='Сопоставляем план, факт и отклонения…';
  root.dataset.started='true';
  const result=await requestAi(db,{action:'analyze',version:protocol,stats,model,effort});
  if(!active())return;
  if(typeof result.answer!=='string'||!result.answer.trim()){
   delete root.dataset.started;
   select.disabled=effortPicker.disabled=false;action.hidden=false;
   return failure(result,model);
  }
  rememberRun(userId,model,effort,size,result.usage);
  label.remove();depth.remove();cost.remove();preview.open=false;
  const period=root.querySelector('[data-period]');
  const meta=document.createElement('div'),modelName=document.createElement('small');
  meta.className='ai-meta';
  period.textContent=dates;
  // Сколько стоил разбор: сам разбор, затем все уточнения и оплаченные попытки.
  let spent=usageCost(model,result.usage),asked=false;
  const showSpent=()=>{
   modelName.textContent=team+' · '+models[model]+(spent==null?'':' · '+moneyLabel(spent)+(asked?' с\u00a0уточнениями':''));
   if(result.usage)modelName.title=usageTitle(result.usage);
  };
  showSpent();
  period.before(meta);
  meta.append(period,modelName);
  status.after(preview);
  root.querySelector('[data-includes]').hidden=true;
  status.replaceChildren();
  status.classList.add('stats-ai-answer');
  const report=document.createElement('div'),evidence=document.createElement('div');
  renderReport(report,result.answer);
  evidence.className='ai-evidence';
  showEvidence(evidence,stats,[],open);
  status.append(report,evidence);
  if(sources.length){
   const links=document.createElement('div');links.className='ai-evidence';
   showEvidence(links,stats,sources,open);status.append(links);
  }
  followUp(root,db,stats,model,effort,result.answer,input,price=>{spent=(spent||0)+price;asked=true;showSpent();});
  const note=document.createElement('small');note.textContent='Выводы ИИ стоит сверить с план-фактом.';status.append(note);
  const nav=document.createElement('div');
  nav.className='ai-nav';
  nav.innerHTML='<button class="btn ghost" type="button">К началу ↑</button><button type="button" class="btn ghost" data-pw="stats-ai-new">Новый разбор</button>';
  root.append(nav);
  const question=root.querySelector('textarea:not([readonly])');
  const jump=document.createElement('button');
  jump.type='button';jump.className='btn ghost';jump.textContent='К вопросу ↓';
  jump.onclick=()=>question.focus();
  meta.append(jump);
  const start=focus=>{
   const pane=root.closest('.pw-context-body');
   if(pane){
    pane.scrollTop=0;
    if(focus)pane.focus({preventScroll:true});
   }
  };
  nav.firstElementChild.onclick=()=>start(true);
  start(false);
 };
 if(options.autostart)action.onclick();
}
