import {plannerHasTaskFilter} from './core/planner-workspace.js';

const errors={
 auth:'Войдите в приложение заново.',forbidden:'Нужны права администратора.',
 missing:'Сначала добавьте ключ OpenAI в настройках.',
 key:'Проверьте ключ OpenAI в настройках. Нужен действующий API-ключ вида sk-…',
 slow:'Между запросами должно пройти 20 секунд.',
 access:'Проверьте доступ проекта OpenAI к модели GPT-5.4 mini.',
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

export function setupAiSettings(root,getDb,confirmDelete){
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
  if(visible)void run('status');
 };
}

// Same measured values as the charts. Exclude all labels, sources, names and identifiers.
export function periodTotals(state,people,{load,metrics},m,road){
 const pair=v=>({plan:v.plan??null,fact:v.fact??null,pending:v.pending?.total??0,complete:!!v.complete});
 return {
  from:state.from,to:state.to,limited:plannerHasTaskFilter(state),teamSize:people.length,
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

export async function openAnalysis(createDialog,db,stats){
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
 status.textContent='В OpenAI уйдут только даты и сводные показатели без имён, адресов и маршрутов. Запрос оплачивается по тарифу вашего API.';
 action.hidden=false;
 action.onclick=async()=>{
  action.hidden=true;action.onclick=null;
  status.textContent='Сопоставляем план, факт и отклонения…';
  const result=await requestAi(db,{action:'analyze',stats});
  if(!panel.open)return;
  if(!result.answer)return failure(result);
  status.replaceChildren();
  status.classList.add('stats-ai-answer');
  for(const [key,title] of [['summary','Главный вывод'],['connections','Как связаны отклонения'],['checks','Что проверить']]){
   const heading=document.createElement('strong'),p=document.createElement('p');
   heading.textContent=title;p.textContent=result.answer[key];status.append(heading,p);
  }
  const note=document.createElement('small');note.textContent='Выводы ИИ стоит сверить с план-фактом.';status.append(note);
 };
}
