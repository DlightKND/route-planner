import {kyivDate,fromKyiv,original,legWarnings} from '../core/gps-edit.js';
import {haversineKm} from '../core/track.js';
import {durationText,acceptedMinutes} from '../fin/gps-review.js';

import {orderCode} from '../entity-codes.js';
// GPS-запись (редизайн «Решение → Расчёт → Разбор по дням»). Чистые функции:
// что попадёт в расчёт, шапка решения, рекомендации и геометрия графика по дням.
// Никаких запросов и DOM: страница передаёт сюда ответ fin_gps_review_view,
// стоянки записи, ленту дороги и план выезда.

const HOUR=3600000;
const r3=v=>Math.round((Number(v)||0)*1000)/1000;
const num=v=>v==null||v===''||!Number.isFinite(Number(v))?null:Number(v);
export const plural=(n,a,b,c)=>{const x=Math.abs(n)%100,y=x%10;return x>10&&x<20?c:y===1?a:y>1&&y<5?b:c;};
const clockOf=ts=>kyivDate(ts).slice(11,16);
const dayOf=ts=>kyivDate(ts).slice(0,10);
const WEEKDAY=['Вс','Пн','Вт','Ср','Чт','Пт','Сб'];

// Номер задания в проверке GPS: строки расчёта несут task_id и прежний номер.
export function taskNo(task){
 if(!task)return '';
 const code=orderCode({id:task.task_id??task.id,number:task.number,code:task.code});
 return code==='—'?'':code;
}
export function taskName(task){
 if(!task)return 'Задание';
 return (taskNo(task)||'Задание')+(task.title?' · '+task.title:'');
}

// Номер стоянки — по порядку во времени, как в ленте и на карте.
export function stayNumbers(stays=[]){
 const order=stays.slice().sort((a,b)=>Date.parse(a.stay_from)-Date.parse(b.stay_from));
 return new Map(order.map((s,i)=>[s.id,i+1]));
}

export function rowHours(row){
 return r3((row?.split?.rows||[]).reduce((a,r)=>a+(Number(r.hours)||0),0));
}

// open — ждёт решения менеджера; ignored — не учитывается; zero — в задании с 0 ч;
// proposed — система учтёт при приёмке; accepted — учтена решением.
export function stayState(row){
 if(!row)return 'open';
 if(row.open??!['approved','rejected'].includes(row.status))return 'open';
 if(row.status==='rejected'||row.decision==='ignore'||row.split?.state==='rejected')return 'ignored';
 if(!rowHours(row))return 'zero';
 if(row.automatic&&row.status!=='approved')return 'proposed';
 return 'accepted';
}

const crewSize=row=>Math.max(1,(row?.crew_ids||[]).length);
function acceptedRecovery(row){
 return (row?.recovery_parts||[]).reduce((a,p)=>a+(num(p.accepted)??(row.recovery==='full'?Number(p.minutes)||0:0)),0);
}

// План выезда (fin_trip_view): часы работы по кругам задания.
export function planHours(plan,taskId){
 const circles=(plan?.circles||[]).filter(c=>c.state!=='cancelled'&&String(c.task_id)===String(taskId));
 if(!circles.length)return null;
 return r3(circles.reduce((a,c)=>a+(Number(c.work_hours)||0),0));
}

// Что попадёт в расчёт: строки заданий, итог, чел·ч и состав.
// Часы задания — из черновика приёмки (так их запишет fin_trip_accept), пока он
// не загружен — из сверки (сумма распределённых стоянок).
export function recordCalc({review,stays=[],plan=null,preview=null,zeroConfirmed=new Set()}){
 const rows=review?.stays||[],numbers=stayNumbers(stays.length?stays:rows);
 const drafted=new Map((preview?.tasks||[]).map(t=>[String(t.task_id),Number(t.hours)||0]));
 const byTask=new Map((review?.tasks||[]).map(t=>[String(t.task_id),{
  task:t,id:String(t.task_id),minutes:r3((drafted.get(String(t.task_id))??(Number(t.hours)||0))*60),plan:planHours(plan,t.task_id),
  recovered:0,personHours:0,chips:[],open:0
 }]));
 const crew=new Set(),openChips=[];
 const states=new Map();
 const ordered=rows.slice().sort((a,b)=>(numbers.get(a.id)||0)-(numbers.get(b.id)||0));
 for(const row of ordered){
  const state=stayState(row),n=numbers.get(row.id);
  states.set(row.id,state);
  if(state==='open'){
   // Нерешённая стоянка ещё не в задании: отдельной строкой «Ждут решения».
   for(const t of byTask.values())if(row.job_id&&t.task.job_id===row.job_id)t.open++;
   openChips.push({id:row.id,n,minutes:Number(row.minutes)||0,state});
   continue;
  }
  if(state==='ignored')continue;
  const split=row.split?.rows||[];
  const hours=rowHours(row),recovery=acceptedRecovery(row);
  if(!split.length){
   for(const t of byTask.values())if(row.job_id&&t.task.job_id===row.job_id)t.chips.push({id:row.id,n,minutes:0,state:'zero'});
   continue;
  }
  for(const id of row.crew_ids||[])crew.add(id);
  for(const part of split){
   const t=byTask.get(String(part.task_id));
   if(!t)continue;
   const h=Number(part.hours)||0;
   t.personHours=r3(t.personHours+h*crewSize(row));
   t.recovered=r3(t.recovered+(hours?recovery*h/hours:0));
   t.chips.push({id:row.id,n,minutes:r3(h*60),state:h?state:'zero'});
  }
 }
 const settled=!!review?.settled;
 const tasks=[...byTask.values()].map(t=>{
  const state=t.open?'open':t.minutes?(settled?'accepted':'calculated'):zeroConfirmed.has(t.id)?'confirmed':settled?'accepted':'zero';
  return {...t,state,diff:t.plan==null?null:r3(t.minutes-t.plan*60)};
 });
 const total={
  minutes:r3(tasks.reduce((a,t)=>a+t.minutes,0)),
  plan:tasks.some(t=>t.plan!=null)?r3(tasks.reduce((a,t)=>a+(t.plan||0),0)):null,
  recovered:r3(tasks.reduce((a,t)=>a+t.recovered,0)),
  personHours:r3(tasks.reduce((a,t)=>a+t.personHours,0)),
  crew:crew.size
 };
 if(total.plan!=null)total.diff=r3(total.minutes-total.plan*60);
 const counted=ordered.filter(r=>['accepted','proposed'].includes(states.get(r.id)));
 return {tasks,total,states,numbers,openChips,
  open:ordered.filter(r=>states.get(r.id)==='open'),
  ignored:ordered.filter(r=>states.get(r.id)==='ignored'),
  proposed:ordered.filter(r=>states.get(r.id)==='proposed'),
  counted,
  zero:tasks.filter(t=>t.state==='zero'),
  confirmed:tasks.filter(t=>t.state==='confirmed')};
}

function numberList(rows,numbers){
 const list=rows.map(r=>numbers.get(r.id)).filter(Boolean);
 return list.length>3?list.length+' '+plural(list.length,'стоянку','стоянки','стоянок'):
  (list.length===1?'стоянку ':'стоянки ')+list.join(', ');
}

// Одна фраза под статусом: как система распределила стоянки.
export function splitSentence(calc){
 const total=calc.states.size;
 if(!total)return 'Стоянок в записи нет.';
 if(calc.open.length)return `Разобрано ${total-calc.open.length} из ${total}. ${calc.open.length} ${plural(calc.open.length,'стоянка ждёт','стоянки ждут','стоянок ждут')} решения.`;
 const parts=[];
 for(const t of calc.tasks){
  const ids=new Set(t.chips.filter(c=>['accepted','proposed'].includes(c.state)).map(c=>c.id));
  if(ids.size)parts.push(`${ids.size} — в задании ${taskNo(t.task)||t.task.title||''}`);
 }
 if(calc.ignored.length)parts.push(`${calc.ignored.length} не ${calc.ignored.length===1?'учитывается':'учитываются'}`);
 if(calc.proposed.length)parts.push(`${numberList(calc.proposed,calc.numbers)} система учтёт при приёмке`);
 const head=`${total} ${plural(total,'стоянка распределена','стоянки распределены','стоянок распределены')}`;
 return parts.length?head+': '+parts.join(', ')+'.':head+'.';
}

// Шапка решения: тон, заголовок, пояснение, главная кнопка и причина её недоступности.
export function recordHeader({review,calc,block='',issue=null,flaggedRoad=false,edited=null,editable=true,canReopen=false}){
 if(!review)return {tone:'neutral',title:'Загружаем запись…',text:'',primary:null};
 if(block)return {tone:'bad',title:'Обновите сверку',text:block,primary:{key:'refresh-review',label:'Обновить сверку'}};
 const counts=review.counts||{total:0,decided:0,open:0};
 if(review.settled)return {tone:'ok',title:'Выезд принят',text:`Разобрано ${counts.decided} из ${counts.total}. Чтобы изменить решения, верните запись на проверку.`,
  primary:canReopen?{key:'fin-reopen',label:'Вернуть на проверку',secondary:true}:{key:'open-trip',label:'Открыть выезд →',secondary:true}};
 const status=review.trip?.status;
 if(!['finished','done'].includes(status))return {tone:'neutral',title:'Выезд ещё не завершён',
  text:`Разобрано ${counts.decided} из ${counts.total}. Принять можно после завершения выезда.`,primary:{key:'open-trip',label:'Открыть выезд →',secondary:true}};
 if(flaggedRoad&&issue?.kind!=='gps_change'&&review.editable)return {tone:'bad',title:'Приёмка недоступна',
  text:issue?.text||'Один участок дороги отложен или требует проверки.',primary:{key:'check-road',label:'Проверить дорогу'},reason:'Принять — после проверки дороги'};
 if(issue&&review.editable)return {tone:'bad',title:'Приёмка недоступна',text:issue.text||'Запись изменилась после правок.',
  primary:{key:'review-edits',label:'Проверить правки'},reason:'Принять — после проверки правок'};
 if(calc.open.length)return {tone:'need',title:`Решите ${calc.open.length} ${plural(calc.open.length,'стоянку','стоянки','стоянок')}`,
  text:splitSentence(calc),primary:{key:'next-issue',label:'Следующая стоянка'}};
 const zero=calc.zero;
 if(edited)return {tone:'need',title:'Решение не сохранено',text:'Сохраните решение или отмените правку в панели стоянки.',
  primary:editable?{key:'fin-accept',label:'Принять выезд'}:null,reason:'Сначала сохраните решение или отмените правку'};
 if(zero.length)return {tone:'need',title:`Подтвердите ${zero.length} ${plural(zero.length,'пункт','пункта','пунктов')}`,text:splitSentence(calc),
  primary:editable&&review.can_accept?{key:'fin-accept',label:'Принять выезд'}:null,
  reason:'Без часов: '+zero.map(t=>taskNo(t.task)||taskName(t.task)).join(', ')+' — подтвердите здесь или в окне приёмки'};
 if(review.can_accept&&editable)return {tone:'ok',title:'Готов к приёмке',text:splitSentence(calc),primary:{key:'fin-accept',label:'Принять выезд'}};
 return {tone:'neutral',title:'Приёмка недоступна',text:splitSentence(calc),primary:{key:'open-trip',label:'Открыть выезд →',secondary:true}};
}

// Подсказки, которые не мешают приёмке: дубль стоянки и ночёвка рядом с базой.
export function recordRecommendations({review,stays=[],calc,depot=null}){
 const out=[];
 if(!review||review.settled)return out;
 const rows=new Map((review.stays||[]).map(r=>[r.id,r]));
 const counted=id=>['accepted','proposed'].includes(calc.states.get(id));
 const ordered=stays.slice().sort((a,b)=>Date.parse(a.stay_from)-Date.parse(b.stay_from));
 for(let i=0;i<ordered.length;i++)for(let j=i+1;j<ordered.length;j++){
  const a=ordered[i],b=ordered[j];
  if(Date.parse(b.stay_from)>=Date.parse(a.stay_to))break;
  const overlap=(Math.min(Date.parse(a.stay_to),Date.parse(b.stay_to))-Date.parse(b.stay_from))/60000;
  if(overlap<1||(!counted(a.id)&&!counted(b.id)))continue;
  const na=calc.numbers.get(a.id),nb=calc.numbers.get(b.id);
  const both=counted(a.id)&&counted(b.id),dup=counted(b.id)?b:a,other=dup===b?a:b;
  out.push({key:'overlap:'+a.id+':'+b.id,stayId:dup.id,
   title:both?`Стоянки ${na} и ${nb} пересекаются`:`Стоянка ${calc.numbers.get(dup.id)} похожа на дубль`,
   text:both?`Общие ${durationText(overlap)} учтены в обеих стоянках. Проверьте, не одно ли это время.`:
    `${durationText(overlap)} внутри стоянки ${calc.numbers.get(other.id)}, которая не учитывается. Стоянка ${calc.numbers.get(dup.id)} сейчас учтена.`});
 }
 if(depot?.lat!=null&&depot?.lng!=null){
  for(const s of ordered){
   const from=Date.parse(s.stay_from),to=Date.parse(s.stay_to);
   if(dayOf(from)===dayOf(to)||to-from<4*HOUR||s.lat==null||s.lng==null)continue;
   const km=haversineKm({lat:+s.lat,lng:+s.lng},{lat:+depot.lat,lng:+depot.lng});
   if(km>5||!rows.has(s.id))continue;
   out.push({key:'night:'+s.id,stayId:s.id,title:`Ночёвка в ${km.toLocaleString('ru-RU',{maximumFractionDigits:1})} км от базы`,
    text:`Стоянка ${calc.numbers.get(s.id)}, ${clockOf(from)} – ${clockOf(to)}. Если экипаж ночевал дома, поправьте возврат или ночи в окне приёмки.`});
  }
 }
 return out;
}

// Вид отрезка дороги: источник пути и что с ним сделали.
export function roadKind(item,legs=[]){
 const pieces=legs.filter(l=>item.legs?.includes(l.index));
 const mode=pieces.find(l=>l.s.gps_mode)?.s.gps_mode||'';
 if(mode==='defer')return {kind:'defer',label:'Не уточнён',pieces};
 if(mode==='manual')return {kind:'manual',label:'Вручную',pieces};
 if(mode==='reverse')return {kind:'rest',label:'Обратный путь',pieces};
 if(mode==='route')return {kind:'rest',label:'Путь исправлен',pieces};
 if(pieces.length)return {kind:'rest',label:item.lineKm>0&&!item.km?'По прямой':'Достроено',pieces};
 if(!item.measured)return {kind:'none',label:'Нет данных GPS',pieces};
 return {kind:'gps',label:'По GPS',pieces};
}

function nextDay(key){
 const d=new Date(key+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+1);return d.toISOString().slice(0,10);
}
const dayLabel=key=>{const d=new Date(key+'T12:00:00Z');return WEEKDAY[d.getUTCDay()]+' '+key.slice(8,10)+'.'+key.slice(5,7);};

// График по дням. Позиции — проценты окна часов дня (lo–hi), чтобы разметка
// тянулась по ширине без пересчёта.
export function recordDays({trip,stays=[],feed=[],review,calc,legs=[]}){
 const rows=new Map((review?.stays||[]).map(r=>[r.id,r]));
 const times=[Date.parse(trip?.started_at),Date.parse(trip?.finished_at),
  ...stays.flatMap(s=>[Date.parse(s.stay_from),Date.parse(s.stay_to)]),...feed.flatMap(f=>[f.start,f.end])].filter(Number.isFinite);
 if(!times.length)return [];
 const first=Number.isFinite(Date.parse(trip?.started_at))?Date.parse(trip.started_at):Math.min(...times);
 const last=Number.isFinite(Date.parse(trip?.finished_at))?Date.parse(trip.finished_at):Math.max(...times);
 const days=[];
 for(let key=dayOf(first),guard=0;key<=dayOf(last)&&guard<62;key=nextDay(key),guard++){
  const start=fromKyiv(key+'T00:00'),end=fromKyiv(nextDay(key)+'T00:00');
  const hours=[];
  // Ночь через полночь не растягивает окно на сутки, но час её края остаётся виден.
  const keep=(a,b)=>{
   if(a>=start&&a<end){hours.push((a-start)/HOUR);if(b>end)hours.push(Math.min(24,(a-start)/HOUR+1));}
   if(b>start&&b<=end){hours.push((b-start)/HOUR);if(a<start)hours.push(Math.max(0,(b-start)/HOUR-1));}
  };
  const dayStays=stays.filter(s=>Date.parse(s.stay_to)>start&&Date.parse(s.stay_from)<end);
  const dayRoads=feed.filter(f=>f.kind==='road'&&f.end>start&&f.start<end);
  for(const s of dayStays)keep(Date.parse(s.stay_from),Date.parse(s.stay_to));
  for(const f of dayRoads)keep(f.start,f.end);
  if(first>=start&&first<end)hours.push((first-start)/HOUR);
  if(last>start&&last<=end)hours.push((last-start)/HOUR);
  // Чётные границы: сетка через два часа совпадает с подписями шкалы.
  const lo=Math.max(0,Math.min(6,Math.floor(Math.min(...hours,24)/2)*2));
  const hi=Math.min(24,Math.max(22,Math.ceil(Math.max(...hours,0)/2)*2));
  const a0=start+lo*HOUR,a1=start+hi*HOUR,span=a1-a0;
  const place=(a,b)=>{const x=Math.max(a,a0),y=Math.min(b,a1);return y<=x?null:{x:r3((x-a0)/span*100),w:r3(Math.max((y-x)/span*100,.35))};};
  const blocks=dayStays.map(s=>{
   const a=Date.parse(s.stay_from),b=Date.parse(s.stay_to),row=rows.get(s.id),box=place(a,b);
   if(!box)return null;
   const ev=s.presence_evidence||{};
   const pieces=[...(ev.gps_intervals||[]).map(p=>({kind:'gps',...place(Date.parse(p.from),Date.parse(p.to))})),
    ...(ev.recovery_parts||[]).map(p=>({kind:'rec',...place(Date.parse(p.from),Date.parse(p.to))}))]
    .filter(p=>p.x!=null).map(p=>({...p,x:r3((p.x-box.x)/box.w*100),w:r3(p.w/box.w*100)}));
   // Без разбора по интервалам стоянка целиком подтверждена GPS; ручная — без GPS.
   if(!pieces.length&&!row?.manual&&!s.manual_origin)pieces.push({kind:'gps',x:0,w:100});
   return {id:s.id,n:calc.numbers.get(s.id),...box,from:a,to:b,state:calc.states.get(s.id)||stayState(row),
    night:(a<start||b>end)&&b-a>=4*HOUR,minutes:Number(row?.minutes)||Math.round((b-a)/60000),pieces};
  }).filter(Boolean);
  const roads=dayRoads.map(f=>{
   const box=place(f.start,f.end);if(!box)return null;
   const {kind,label,pieces}=roadKind(f,legs);
   return {id:f.id,...box,kind,label,editable:pieces.length>0,pending:pieces.some(l=>l.pending),km:r3((Number(f.km)||0)+(Number(f.lineKm)||0)),from:f.start,to:f.end};
  }).filter(Boolean);
  const tasks=calc.tasks.map(t=>({task:t,blocks:t.chips.map(c=>{const b=blocks.find(x=>x.id===c.id);return b?{...c,x:b.x,w:b.w}:null;}).filter(Boolean)}))
   .filter(t=>t.blocks.length);
  const km=r3(dayRoads.filter(f=>f.start>=start).reduce((s,f)=>s+(Number(f.km)||0)+(Number(f.lineKm)||0),0));
  const started=dayStays.filter(s=>Date.parse(s.stay_from)>=start).length;
  const lead=first>=start&&first<end?'выезд '+clockOf(first):last>start&&last<=end?'возврат '+clockOf(last):'';
  const summary=[lead,km?km.toLocaleString('ru-RU',{maximumFractionDigits:1})+' км':'',started?started+' '+plural(started,'стоянка','стоянки','стоянок'):''].filter(Boolean).join(' · ');
  const ticks=[];for(let h=lo;h<=hi;h+=2)ticks.push({h,x:r3((h-lo)/(hi-lo)*100)});
  days.push({key,label:dayLabel(key),summary,lo,hi,ticks,blocks,roads,tasks,
   open:blocks.some(b=>b.state==='open')||roads.some(r=>r.pending||r.kind==='defer')});
 }
 return days;
}

// Участок дороги для панели: что записал GPS, как достроено, сколько в пробег.
export function roadInfo(leg){
 if(!leg?.s)return null;
 const s=leg.s,o=original(s);
 const from=Date.parse(s.fromTs),to=Date.parse(s.toTs);
 const seconds=Number(s.driveSeconds)||(to-from)/1000;
 const warn=legWarnings(s,seconds);
 return {from,to,gapFrom:Date.parse(o.gapFromTs||o.fromTs),gapTo:Date.parse(o.gapToTs||o.toTs),
  km:num(s.km),direct:warn.direct??null,offset:warn.offset??null,speed:warn.speed??null,risk:!!(warn.risk||leg.risk),
  minutes:Math.round(seconds/60),mode:s.gps_mode||'',source:s.gps_source||'',kind:s.kind,pending:!!leg.pending,edited:s.gps_original!=null};
}

// Как изменится расчёт, если сохранить черновик решения по стоянке.
export function choiceImpact({row,choice,calc}){
 if(!row||!choice||!calc)return null;
 const minutes=acceptedMinutes(row,choice);
 if(minutes==null)return null;
 const next=new Map();
 if(choice.decision==='split'){
  for(const [id,h] of Object.entries(choice.split||{}))if(Number(h)>0)next.set(String(id),r3(Number(h)*60));
 }else if(choice.decision!=='ignore'&&choice.task)next.set(String(choice.task),r3(minutes));
 const prev=new Map((row.split?.rows||[]).map(r=>[String(r.task_id),r3((Number(r.hours)||0)*60)]));
 const lines=[...new Set([...prev.keys(),...next.keys()])].map(id=>{
  const t=calc.tasks.find(x=>x.id===id),before=t?.minutes||0;
  return {task:t?.task||{task_id:id},before,after:r3(before-(prev.get(id)||0)+(next.get(id)||0))};
 }).filter(l=>Math.abs(l.after-l.before)>=.5);
 const delta=lines.reduce((a,l)=>a+l.after-l.before,0);
 return {minutes,lines,total:{before:calc.total.minutes,after:r3(calc.total.minutes+delta)}};
}

// Вид «Список»: таблица стоянок и таблица участков дороги.
export function recordRows({feed=[],legs=[],review,calc,stays=[],title=()=>''}){
 const rows=new Map((review?.stays||[]).map(r=>[r.id,r]));
 const tasks=review?.tasks||[];
 const stayRows=stays.slice().sort((a,b)=>Date.parse(a.stay_from)-Date.parse(b.stay_from)).map(s=>{
  const row=rows.get(s.id),state=calc?.states.get(s.id)||stayState(row);
  const ev=s.presence_evidence||{};
  const gps=(ev.gps_intervals||[]).reduce((a,p)=>a+(Date.parse(p.to)-Date.parse(p.from))/60000,0);
  const rec=(ev.recovery_parts||[]).reduce((a,p)=>a+(Number(p.minutes)||0),0);
  const split=(row?.split?.rows||[]).map(r=>{const t=tasks.find(x=>x.task_id===r.task_id);return {task:t,minutes:r3((Number(r.hours)||0)*60)};});
  return {id:s.id,n:calc?.numbers.get(s.id),from:Date.parse(s.stay_from),to:Date.parse(s.stay_to),title:title(s),state,
   gps:ev.gps_intervals?r3(gps):null,recovered:r3(rec),split,minutes:Number(row?.minutes)||Math.round((Date.parse(s.stay_to)-Date.parse(s.stay_from))/60000),manual:!!(row?.manual||s.manual_origin)};
 });
 const roadRows=feed.filter(f=>f.kind==='road').map(f=>{
  const {kind,label,pieces}=roadKind(f,legs);
  const leg=pieces.find(l=>l.pending)||pieces[0];
  const info=leg?roadInfo(leg):null;
  const minutes=Math.max(0,(f.end-f.start)/60000);
  const km=r3((Number(f.km)||0)+(Number(f.lineKm)||0));
  return {id:f.id,from:f.start,to:f.end,title:f.title||'',kind,label,km,direct:info?.direct??null,
   speed:minutes>0&&km>0?Math.round(km/(minutes/60)):null,editable:pieces.length>0,pending:pieces.some(l=>l.pending),risk:!!info?.risk,
   status:kind==='defer'?'Отложен':pieces.some(l=>l.pending)||info?.risk?'Проверить':kind==='manual'?'Вручную':kind==='gps'?'GPS':kind==='none'?'Нет данных':'Расчёт'};
 });
 return {stays:stayRows,roads:roadRows};
}

// Стоянки GPS-записи без выезда: участки без движения от 10 минут в одной точке.
export function observedSourceStops(parts){
 const minutes=s=>(Date.parse(s.stay_to)-Date.parse(s.stay_from))/60000;
 return parts.flatMap(part=>{
  const stops=[];
  let start=null,last=null;
  const finish=()=>{
   if(start&&last&&Date.parse(last.ts)-Date.parse(start.ts)>=600000){
    const stay={id:'observed-'+start.ts,stay_from:start.ts,stay_to:last.ts,lat:+start.lat,lng:+start.lng,status:'detected'};
    stay.minutes_raw=minutes(stay);stops.push(stay);
   }
   start=last=null;
  };
  for(const point of part){
   if(point.status!=='idle'){finish();continue;}
   if(start&&(Math.abs(point.lat-start.lat)>.001||Math.abs(point.lng-start.lng)>.001))finish();
   start??=point;last=point;
  }
  finish();return stops;
 });
}

// Стоянка выезда, к которой относится выбор, сделанный до привязки GPS-записи.
export function matchSourceStay(stays,draft){
 const key=s=>`${Date.parse(s.stay_from)}/${Date.parse(s.stay_to)}`;
 const exact=stays.filter(s=>!s.manual_origin&&key(s)===key(draft));
 if(exact.length===1)return exact[0];
 const start=Date.parse(draft.stay_from),end=Date.parse(draft.stay_to);
 const near=stays.filter(s=>{
  if(s.manual_origin||s.lat==null||s.lng==null||Math.abs(s.lat-draft.lat)>.003||Math.abs(s.lng-draft.lng)>.003)return false;
  const from=Date.parse(s.stay_from),to=Date.parse(s.stay_to);
  return (Math.min(to,end)-Math.max(from,start))*2>=Math.max(to-from,end-start);
 });
 return near.length===1?near[0]:null;
}
