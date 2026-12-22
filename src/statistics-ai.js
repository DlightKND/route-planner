import {models,defaultModel,allowedModel} from '../supabase/functions/stats-ai/models.js';
import {ratios} from '../supabase/functions/stats-ai/ratios.js';
import {plannerHasTaskFilter} from './core/planner-workspace.js';

const errors={
 auth:'Войдите в приложение заново.',forbidden:'Нужны права администратора.',
 missing:'Сначала добавьте ключ OpenAI в настройках.',
 key:'Проверьте ключ OpenAI в настройках. Нужен действующий API-ключ вида sk-…',
 slow:'Между запросами должно пройти 20 секунд.',
 access:'Проверьте доступ проекта OpenAI к выбранной модели.',
 quota:'OpenAI ограничил запросы. Проверьте баланс и лимиты API.',
 provider:'OpenAI не завершил разбор. Попробуйте позже.',
 invalid:'Не удалось подготовить показатели. Обновите статистику.',
 service:'Сервис ИИ недоступен. Проверьте подключение и попробуйте позже.'
};

export async function requestAi(db,body){
 try{
  const {data,error}=await db.functions.invoke('stats-ai',{body});
  const code=error?(await error.context?.json?.())?.code||'service':data?.code;
  if(!code&&data)return data;
  return {code,message:errors[code]||errors.service};
 }catch{return {code:'service',message:errors.service};}
}

function modelPicker(userId,saveDefault){
 const key='stats-ai-model:'+userId;
 const label=document.createElement('label'),select=document.createElement('select');
 label.className='field';
 label.textContent=saveDefault?'Модель по умолчанию на этом устройстве':'Модель для этого разбора';
 for(const [id,name] of Object.entries(models)){
  const option=document.createElement('option');
  option.value=id;option.textContent=name;select.append(option);
 }
 let saved;
 try{saved=window.localStorage.getItem(key);}catch{}
 select.value=allowedModel(saved)?saved:defaultModel;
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
 const pair=v=>({plan:v.plan??null,fact:v.fact??null,pending:v.pending?.total??0,complete:!!v.complete});
 return {
  peak:peak?{date:peak[0],hours:peak[1]}:null,from:state.from,to:state.to,limited:plannerHasTaskFilter(state),teamSize:people.length,
  tasks:m.tasks,accepted:m.accepted,trips:m.trips,completed:m.completed,
  load:pair(load),fund:load.cap,overtime:pair({plan:load.overPlan,fact:load.overFact?.total,complete:load.complete}),
  warranty:load.war?pair({...load.war,complete:load.complete}):null,
  ...Object.fromEntries(metrics.map(v=>[v.key,pair(v)])),
  partialGpsTrips:road.unknown+(road.partial||0),vehicleRoadHours:m.roadDuration??null,vehicleWaitHours:m.tripWaitDuration??null
 };
}

export function financialTotals(fin,currency){
 if(!fin)return null;
 const amounts=v=>v?Object.fromEntries(['revenue','cost','labor','travel_cost','parts_cost'].map(k=>[k,v[k]==null?null:Number(v[k])])):null;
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
  const button=add('button',label+' '+(v.number??'')+' · '+metric+' '+(diff>0?'+':'')+
    diff.toLocaleString('ru-RU',{maximumFractionDigits:2})+' '+stats.finance.currency+' →');
  button.type='button';button.className='btn ghost';button.onclick=()=>open(v);
 });
}

function followUp(root,db,stats,model){
 const label=document.createElement('label'),input=document.createElement('textarea'),send=document.createElement('button');
 label.className='field';label.textContent='Уточнить по этому периоду';
 input.maxLength=350;input.rows=2;input.placeholder='Например, что сильнее повлияло на результат?';
 label.append(input);
 const note=document.createElement('small'),answer=document.createElement('div');
 note.textContent='Отдельный платный запрос с теми же данными. Не вводите имена и адреса.';
 send.textContent='Спросить';send.type='button';send.className='btn';send.disabled=true;
 answer.setAttribute('role','status');answer.className='ai-followup';
 input.oninput=()=>{send.disabled=!input.value.trim();};
 send.onclick=async()=>{
  send.disabled=input.disabled=true;
  answer.textContent='Готовим ответ…';
  const result=await requestAi(db,{action:'analyze',stats,model,question:input.value.trim()});
  answer.textContent=result.message||[result.answer.summary,result.answer.connections,result.answer.checks].join('\n\n');
  send.disabled=input.disabled=false;
 };
 root.append(label,note,send,answer);
}

export async function openAnalysis(createDialog,db,stats,sources=[],open=()=>{},userId){
 stats={...stats,drivers:sources.map(({trip,plan,fact})=>({trip,plan,fact}))};
 const panel=createDialog('ИИ-разбор периода',`
  <section class="stats-ai">
   <strong data-period></strong>
   <p data-includes></p>
   <div role="status" aria-live="polite">Проверяем настройки…</div>
   <button type="button" class="btn primary amber" hidden>Получить разбор</button>
  </section>`);
 const root=panel.querySelector('.stats-ai'),status=root.querySelector('[role=status]'),action=root.querySelector('button');
 panel.querySelector('footer [data-pw-dialog-close]').textContent='Закрыть';
 const date=d=>d.split('-').reverse().join('.');
 root.querySelector('[data-period]').textContent=date(stats.from)+' — '+date(stats.to)+' · Инженеров '+stats.teamSize;
 const scope=stats.finance?' и финансы':stats.limited?'. Финансы исключены из-за фильтра заданий':'. Финансы недоступны';
 root.querySelector('[data-includes]').textContent='Загрузка, работы, дорога, пробег, длительность выездов'+scope+'.';
 if(!stats.tasks&&!stats.trips&&!stats.load.plan&&stats.load.fact==null&&!stats.finance?.plan?.revenue){
  status.textContent='Нет данных для разбора. Выберите другой период или измените фильтры.';return;
 }
 function failure(result){
  status.textContent=result.message||errors.missing;
  if(!result.message||['key','missing'].includes(result.code)){
   action.hidden=false;action.textContent='Настроить ключ';
   action.onclick=()=>{panel.close();window.location.hash='#/settings/ai';};
  }
 }
 const check=await requestAi(db,{action:'status'});
 if(!panel.open)return;
 if(!check.configured)return failure(check);
 status.textContent='В OpenAI уйдут итоги, дата пика сверхурочных и суммы крупнейших отклонений по выездам и заданиям без имён, адресов и номеров. Запрос оплачивается по тарифу вашего API.';
 const {label,select}=modelPicker(userId,false);
 status.before(label);
 action.hidden=false;
 action.onclick=async()=>{
  const model=select.value;
  select.disabled=true;action.hidden=true;
  status.textContent='Сопоставляем план, факт и отклонения…';
  const result=await requestAi(db,{action:'analyze',stats,model});
  if(!panel.open)return;
  if(!result.answer){
   select.disabled=false;action.hidden=false;
   return failure(result);
  }
  label.remove();
  root.querySelector('[data-period]').append(' · '+models[model]);
  root.querySelector('[data-includes]').hidden=true;
  status.replaceChildren();
  status.classList.add('stats-ai-answer');
  for(const [key,title] of [['summary','Главный вывод'],['connections','Как связаны отклонения'],['checks','Что проверить']]){
   const heading=document.createElement('strong'),p=document.createElement('p');
   heading.textContent=title;p.textContent=result.answer[key];status.append(heading,p);
   if(key==='summary'){
    const evidence=document.createElement('div');evidence.className='ai-evidence';
    showEvidence(evidence,stats,[],open);status.append(evidence);
   }
  }
  if(sources.length){
   const links=document.createElement('div');links.className='ai-evidence';
   showEvidence(links,stats,sources,row=>{panel.close();open(row);});status.append(links);
  }
  followUp(root,db,stats,model);
  const note=document.createElement('small');note.textContent='Выводы ИИ стоит сверить с план-фактом.';status.append(note);
 };
}
