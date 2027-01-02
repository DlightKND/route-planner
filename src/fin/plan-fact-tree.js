import {tripFieldWork} from './field-work.js';
import {branchState,isOpen,setBranch,toggleAllButtons} from '../ui/branch-state.js';
import {esc} from './plan-fact-ui.js';
import {finSpan} from './format.js';
import {num,plus,measure,difference,labels,travel,sections,overCost,canReview,canAccept} from './plan-fact-data.js';

import {jobCode,orderCode,tripCode} from '../entity-codes.js';
const taskNo=(id,n)=>orderCode({id,number:n});
const tripNo=(id,n)=>tripCode({id,number:n});
const icons={
 edit:'M13 6l5 5M4 20l5-1L20 8a2 2 0 0 0 0-3l-1-1a2 2 0 0 0-3 0L5 15z',
 gps:'M12 22s7-7 7-13a7 7 0 1 0-14 0c0 6 7 13 7 13ZM9.5 9a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0',
 lock:'M6 10V8a6 6 0 0 1 12 0v2M4 10h16v11H4zM12 14v3',
 task:'M8 5H5v16h14V5h-3M9 3h6v4H9zM9 13l2 2 4-4',
 info:'M12 11v5M12 8h.01M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0',
 alert:'M10 5 2 19a1.5 1.5 0 0 0 1 2h18a1.5 1.5 0 0 0 1-2L14 5a2.3 2.3 0 0 0-4 0ZM12 10v4M12 17h.01'
};
const ico=name=>`<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="${icons[name]}"/></svg>`;
const decimal=x=>x==null?'—':String(Math.round(x*1000)/1000).replace('.',',').replace('-','−');
const pct=n=>n==null?'—':decimal(Math.round(n*100)/100)+'%';
const percent=([p,f],partial=false)=>{
 const d=difference([p,f],partial);
 return d===null||p===0?null:(d>0?'+':'')+pct(d/Math.abs(p)*100);
};

const arrow=open=>`<span aria-hidden="true" class="pf-arr ${open?'down':''}"></span>`;
const tag=(label,tone='')=>`<span class="pf-tag ${tone}">${esc(label)}</span>`;
const hint=text=>`<span class="hint-small">${esc(text)}</span>`;
const trigger=key=>`data-tree="${esc(key)}"`;
const btn=(key,label,cls='',extra='')=>`<button type="button" class="${cls}" ${trigger(key)} ${extra}>${label}</button>`;
const cfg=(isOpen,id)=>`aria-expanded="${isOpen}" aria-controls="${esc(id)}"`;
const note=text=>`<div class="note">${esc(text)}</div>`;
const join=xs=>xs.filter(Boolean).join(' · ');
const travelStatus=t=>t.accepted?tag('Факт принят','ok'):canReview(t)?tag('Ждёт сверки','wait'):
  tag(({planned:'Запланирован',in_progress:'В пути',cancelled:'Отменён'})[t.status]||'Нет факта');
const units=n=>n==null?'—':decimal(n)+' км';
const duration=h=>{
  if(num(h)==null)return '—';
  const min=Math.round(h*60);
  return min<60?min+' мин':Math.floor(min/60)+' ч'+(min%60?' '+min%60+' мин':'');
};
const titles={request:'Вся заявка',task:'Всё задание',trip:'Весь выезд'};
const format=new Intl.NumberFormat('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2});
export function amount(n){return n==null?'—':(n<0?'−':'')+format.format(Math.abs(n)/100)}
const signed=n=>n==null?'—':(n>0?'+':'')+amount(n);
const numDiff=x=>x==null?'—':(x>0?'+':'')+decimal(x);
const change=(label,n,unit)=>n==null?'':!n?label+' по плану':label+' '+(n>0?'выше':'ниже')+' плана на '+amount(Math.abs(n))+' '+unit;

export function initialTree(model,{metric,fromTask,fromTrip,inherit,remembered}={}){
 const order=model.level==='task';
 const active=model.links?.find(r=>order?r.id===fromTrip:r.tid===fromTask);
 const focus=active?active.id+':'+active.tid:null;
 const saved=inherit||remembered;
 let branches=saved?.branches||branchState();
 if(active){
  branches=setBranch(branches,'circle:'+focus,true);
  if(order)branches=setBranch(branches,'expand:'+model.id,true);
 }else if(order&&!saved)branches=setBranch(branches,'branch:'+model.id,true);
 return {metric:labels[metric]?metric:saved?.metric??0,branches,focus:focus||saved?.focus||null};
}

export function renderTree(unit,state=initialTree(unit),options={}){
 const {metric,branches}=state;
 const shownKey=key=>isOpen(branches,key);
 const {currency='грн',catalogHref='#/catalog/works',details=new Map(),routes=new Map()}=options;
 const job=unit.level==='request',order=unit.level==='task',route=unit.level==='trip';
 const uid='pf-'+unit.level+'-';
 const target=(open,id)=>cfg(open,uid+id);
 const children=(id,show,body,cls='')=>`<div class="pf-children ${cls}" id="${esc(uid+id)}" ${show?'':'hidden'}>${show?body:''}</div>`;
 const tasks=job?unit.tasks:order?[unit]:unit.tasks.map(t=>({...t,id:t.task_id}));
 const trips=job?unit.trips:order?unit.links:[unit];
 const pending=unit.partial,metricName=unit.hideMoney?'':labels[metric],cash=r=>measure(r,metric);
 const coin=esc(currency),money=n=>n==null?'—':amount(n)+' '+coin;
 const unitTitle=titles[unit.level];
 const control=(key,icon,label,primary=false,extra='')=>btn(key,ico(icon)+esc(label),'command'+(primary?' primary':''),extra);
 const taskLink=(id,n,text='')=>`<a class="pf-link" data-fin-open-task="${esc(id)}" href="#/order/${encodeURIComponent(id)}/plan-fact">${esc(text||'Задание '+taskNo(id,n))}</a>`;
 const tripLink=(v,tid,text='')=>`<a class="pf-link" data-fin-open-trip="${esc(v.id)}" data-source-task="${esc(tid)}" href="#/trip/${encodeURIComponent(v.id)}/economy">${esc(text||'Выезд '+tripNo(v.id,v.number))}</a>`;
 const gps=(v,primary=false)=>control('gps:'+v.id,'gps',route?'Сверить данные GPS':'Сверить GPS '+tripNo(v.id,v.number),primary,'data-fin-open-gps');
 const over=(a,partial=false)=>!partial&&overCost(a)?tag('Перерасход '+signed(a[3]-a[2])+' '+currency,'wait'):'';
 const warning=route&&unit.costExceeds;
 function keys(title='Суммы, '+coin){
  return `<div class="u-grid u-keys"><span>${title}</span><span>План</span><span>Факт</span><span aria-label="Разница, факт минус план">Разница</span></div>`;
 }
 function deltaText(p,incomplete,fmt,withPct){
  const d=difference(p,incomplete),how=withPct?percent(p,incomplete):null;
  return `<span class="u-d${!d?' still':''}">${fmt(d)}${how&&d?'<small class="relative">'+how+'</small>':''}</span>`;
 }
 function item(label,p,style='',note='',partial=false,opt={}){
  const fmt=opt.fmt||amount;
  const line=`<span class="u-title">${label}</span><span class="u-p" aria-label="План ${fmt(p[0])}">${fmt(p[0])}</span><span class="u-f${p[1]==null?' empty':''}" aria-label="Факт ${fmt(p[1])}">${fmt(p[1])}</span>${deltaText(p,partial,opt.fmtDiff||signed,opt.percent)}${note?'<span class="u-meta">'+note+'</span>':''}`;
  const cl='u-grid u-line '+style;
  return opt.action?btn(opt.action,line,cl,opt.extra||''):`<div class="${cl}">${line}</div>`;
 }
 const math=(rows,withPct=true)=>'<div class="calc">'+rows.map(([k,a,b,fmt=amount,partial=false])=>`<div class="u-grid r-calc"><span>${k}</span><span>${fmt(a)}</span><b>${fmt(b)}</b>${deltaText([a,b],partial,fmt===amount?signed:numDiff,withPct)}</div>`).join('')+'</div>';

 function explanation(){
  if(pending){
   if(route)return unit.status==='in_progress'?'Выезд в пути. Факт появится после сверки GPS.':
     canReview(unit)?'После сверки GPS появятся фактический пробег, суммы и разница.':'Здесь показан план. Фактические суммы появятся после приёмки выезда.';
   const waiting=trips.filter(canReview);
   const reason=waiting.length?'Сверка GPS · '+waiting.map(t=>tripNo(t.id,t.number)).join(', ')+'.':
     trips.some(t=>!t.accepted)?'Не все выезды приняты.':'Осталось принять работы.';
   return esc(reason)+' '+(unit.values[1]==null?'Суммы появятся после приёмки.':'Показаны принятые суммы. Итоговая разница появится после приёмки.');
  }
  if(warning)return 'Расход превышает фактический приход на '+money(unit.values[3]-unit.values[1])+'.';
  if(metric===2)return change('Приход',difference(measure(unit.values,0)),coin)+', '+change('расход',difference(measure(unit.values,1)),coin)+'.';
  if(route)return unit.links.length>1?'Итог по всему выезду. На каждое задание приходится своя доля.':'Сумма по всему выезду.';
  if(job&&trips.length)return 'В транспортных расходах и приходе учтена только доля этой заявки.';
  const a=difference(cash(unit.values));
  return change(metricName,a,coin)+(order&&a&&!difference(cash(unit.laborSum))?' за счёт транспорта.':'.');
 }
 function actions(){
  const out=[],waiting=trips.filter(canReview),ready=tasks.filter(t=>canAccept(details.get(t.id)?.jobs?details.get(t.id):t));
  if(options.onOpenGps&&waiting.length)out.push(waiting.length===1?gps(waiting[0],true):control('pick:gps','gps','Сверить данные GPS',true,'data-fin-open-gps'));
  if(route&&unit.accepted&&!unit.incomeLocked&&unit.revision!=null)out.push(control('income','edit','Изменить приход',warning,'data-fin-income-edit'));
  if((order||options.onOpenFact)&&options.onOpenFact!==null&&ready.length&&(!route||unit.accepted)){
   out.push(control(ready.length===1?'accept:'+ready[0].id:'pick:accept','task','К приёмке факта',!waiting.length&&!warning,'data-fin-open-fact'));
  }
  return out.length?'<div class="cmds">'+out.join('')+'</div>':'';
 }
 function top(){
  const lines=labels.map((k,i)=>{
   const label=`<span class="u-radio" aria-hidden="true"></span><span>${k}</span>${i===2?'<span class="u-formula">Приход − расход</span>':''}`;
   return item(label,measure(unit.values,i),'u-pick'+(i===2?' u-result':''),'',pending,{percent:true,action:'metric:'+i,extra:`aria-pressed="${metric===i}" aria-controls="${uid}composition"`});
  }).join('');
  const flag=pending?tag(unit.values[1]==null?'Нет факта':'Частичный факт','wait'):ico(warning?'alert':'info');
  const notes=[];
  if(order&&!unit.closed&&num(unit.hours.remainder)>0){
   notes.push(ico('info')+'<span>Распределите '+finSpan(unit.hours.remainder)+' присутствия по работам.</span>');
  }
  if(order&&unit.closed){
   const d=new Date(unit.closedAt);
   const when=unit.closedAt&&!isNaN(+d)?d.toLocaleDateString('ru-RU'):'';
   notes.push(ico('lock')+'<span>'+esc(join(['Задание закрыто '+when,unit.reason]))+' · цифры зафиксированы.</span>');
  }
  if(route&&Object.values(unit.incomeDelta).some(n=>Number(n)))notes.push(ico('edit')+'<span>Приход изменён вручную'+(unit.incomeDeltaReason?' · '+esc(unit.incomeDeltaReason):'')+'</span>');
  if(route&&unit.incomeLocked){
   const locked=tasks.filter(t=>t.closed).map(t=>taskNo(t.id,t.number));
   notes.push(ico('lock')+'<span>Приход зафиксирован после закрытия '+(locked.length>1?'заданий':'задания')+' '+esc(locked.join(', '))+'.</span>');
  }
  return `<section class="pf-box u-summary" aria-label="${unitTitle}, план и факт">${keys(unitTitle+' · '+coin)}
   <div role="group" aria-label="Выберите показатель для разбивки">${lines}</div>
   <div class="u-explain${warning?' loss':''}"><div class="explain-copy"><div class="explain-main">${flag}<span>${explanation()}</span></div>
   ${notes.map(x=>'<div class="explain-line">'+x+'</div>').join('')}</div>${actions()}</div></section>`;
 }

  const figures=(name,values,kind='money',maxMoney)=>{
    const format=kind==='money'?amount:decimal;
    const max=kind==='money'?maxMoney:Math.max(1,...values.map(x=>Math.abs(x||0)));
    const tracks=values.map((z,i)=>`<div class="g-line ${i?'actual-line':'plan-line'}"><span class="g-track"><span style="width:${(Math.abs(z||0)/max*100).toFixed(2)}%"></span></span><span class="g-num">${format(z)}</span></div>`).join('');
    const d=difference(values), change=!d?'':(d>0?'+':'')+format(d);
    return `<div class="g-stat" role="img" aria-label="${name}. План ${format(values[0])}, факт ${format(values[1])}"><div class="g-name"><strong>${name}</strong><span>${change}</span></div>${tracks}</div>`;
  };
  function spark(title,data,items,foot=''){
    const max=Math.max(1,...items.filter(x=>!x[2]).flatMap(x=>x[1]).map(n=>Math.abs(n||0)));
    const a=items.map(x=>figures(x[0],x[1],x[2],max)).join('');
    return `<div class="g-wrap"><div class="g-top"><span class="g-scope"><b>${title}</b><span>${data}</span></span><span class="g-legend"><span>План</span><span>Факт</span></span></div><div class="g-grid g-${items.length}">${a}</div>${foot?`<div class="g-foot">${foot}</div>`:''}</div>`;
  }
  function chart(x,group){
    const goods=group==='mat',jobs=group==='jobs',a=jobs?x.work:goods?x.parts:x.laborSum;
    const list=goods?x.goods:x.jobs;
    const count=(arr,good)=>{
      const part=arr.filter(w=>w.q[0]>0).length;
      const done=arr.length>0&&arr.every(w=>w.q[1]==null)?'—':arr.filter(w=>w.q[1]>0).length;
      return (good?'Материалы':'Работы')+' '+part+' / '+done;
    };
    const number=group?count(list,goods):join([count(x.jobs,false),x.goods.length?count(x.goods,true):'']);
    const items=[[goods?'Продажа, '+coin:'Приход, '+coin,measure(a,0)],['Себестоимость, '+coin,measure(a,1)],['Результат, '+coin,measure(a,2)]];

    const parts=[];
    if(jobs){
     items.unshift(['Объём, чел·ч',x.volumes,'h']);
     if(x.volumes[1]==null)parts.push('Выполнение ещё не принято');
     else if(x.adjustment)parts.push('План заявки учитывает перенос остатка');
     else for(const r of x.jobs){const d=difference(r.q);if(d)parts.push(esc(r.title)+' '+numDiff(d)+' чел·ч')}
    }else if(goods){
     for(const r of x.goods){const d=difference(r.q);if(d)parts.push(esc(r.title)+' '+numDiff(d)+' '+esc(r.unit))}
    }else{
     for(const [key,label] of [['work','Труд'],['parts','Материалы']]){
      if(!x[key])continue;
      const d=difference(measure(x[key],1));
      if(d)parts.push(label+' '+signed(d)+' '+coin);
     }
    }
    const foot=parts.length?(group?'':'Изменение себестоимости'+' · ')+parts.join(' · '):'';
    return spark(group?(jobs?'Только труд · план / факт':'Продажи · план / факт'):'План / факт',number,items,foot);
 }

 function entryDetails(x,r,idx,goods){
  const a=r.values,q=r.q;
  // Действующие ставки могли меняться, а приход может быть исправлен вручную.
  // Показываем среднее за единицу с явной привязкой к сумме из расчёта.
  const rates=side=>q.map((v,i)=>!v||a[side+i]==null?null:Math.round(a[side+i]/v));
  const cost=rates(2),price=rates(0),u=esc(r.unit);
  const name=goods?'Продажа':'Приход';
  const rows=[[goods?'Количество, '+u:'Объём, чел·ч',...q,decimal],
    ['Средний приход за '+u,...price],['Затраты за '+u,...cost],
    [name+', '+coin,...measure(a,0)],['Себестоимость, '+coin,...measure(a,1)],['Результат, '+coin,...measure(a,2)]];
  const info=goods?'Для работы «'+esc(x.jobs[r.idx].title)+'»':q[1]==null?'Расчёт появится после приёмки работы.':
    'Приход взят из расчёта работы. Средние суммы за час учитывают фактический объём и правки.';
  const formula=(i,s,rate)=>{
   if(a[i+s]==null)return '—';
   if(rate[i]==null)return '<b>'+money(a[i+s])+'</b>';
   const equal=Math.round(q[i]*rate[i])===a[i+s];
   return `${decimal(q[i])} ${u} × ${amount(rate[i])} ${equal?'=':'≈'} <b>${money(a[i+s])}</b>`;
  };
  const lines=[0,1].map(i=>`<div><b>${i?'Факт':'План'}</b>${q[i]==null?'<span>Нет данных</span>':
    '<span>'+name+' · '+formula(i,0,price)+'</span><span>Себестоимость · '+formula(i,2,cost)+'</span>'}</div>`).join('');
  const refs=goods?btn('related:'+x.id+':jobs:'+x.jobs[r.idx].key,'К работе «'+esc(x.jobs[r.idx].title)+'»','detail-link'):
   x.goods.map((g,j)=>g.idx===idx?btn('related:'+x.id+':mat:'+g.key,'Материал · '+esc(g.title),'detail-link'):'').join('')+
   `<a class="detail-link" href="#/order/${encodeURIComponent(x.id)}/scope" data-fin-open-work="${esc(r.id)}" data-task="${esc(x.id)}">Открыть работу в смете</a>`;
  const staff=goods?'':`<div class="staff"><span>Норма <b>${decimal(r.norm)} н/ч</b></span>
   <span>Команда <b>${esc(r.team.join(', ')||'не назначена')}</b></span>
   <span>Исполнители <b>${esc(r.people.join(', ')||'—')}</b></span></div>`;
  const total=!goods&&x.goods.some(g=>g.idx===idx)?'<div class="with-parts">'+keys('С материалами')+
    math(labels.map((s,i)=>[s+', '+coin,...measure(r.combined,i)]))+'</div>':'';
  return `<div class="leaf-top">${info}${staff}</div>${keys('Показатель')}${math(rows)}<div class="eqs">${lines}</div>${total}<div class="links">${refs}</div>`;
 }
 function entries(x,k){
  const goods=k==='mat',rows=goods?x.goods:x.jobs;
  return '<div class="tree-items">'+keys(metricName+' · '+coin)+rows.map((r,i)=>{
   const path='entry:'+x.id+':'+k+':'+r.key,open=shownKey(path),key=k+'-'+x.id+'-'+i;
   const q=(goods?'План / продано':'План / факт')+' · '+decimal(r.q[0])+' / '+decimal(r.q[1])+' '+r.unit;
   const info=goods?'':hint('Норма '+decimal(r.norm)+' н/ч')+tag(x.labor[i].state)+
    (r.carryFrom!=null?hint('Остаток из задания '+orderCode(r.carryFrom)):'');
   const delta=!goods&&difference(r.q)>0&&!overCost(r.values)?tag('Сверх плана '+numDiff(difference(r.q))+' ч','wait'):'';
   return item(arrow(open)+'<span>'+esc(r.title)+'</span>',cash(r.values),'leaf-label'+(open?' on':''),
     hint(q)+info+over(r.values)+delta,false,{action:path,extra:target(open,key)+(goods?'':' data-fin-work-details')})+
     children(key,open,open?entryDetails(x,r,i,goods):'','leaf');
  }).join('')+'</div>';
 }
 function hiddenChanges(x,k=''){
  const changes=[];
  if(k!=='mat'&&difference(x.volumes))changes.push('Труд · '+decimal(x.volumes[0])+' → '+decimal(x.volumes[1])+' чел·ч');
  const n=x.goods.filter(r=>difference(r.q)).length;
  if(k!=='jobs'&&n)changes.push('Изменилось количество '+(k?'':'материалов ')+'по '+n+' '+(n===1?'позиции':'позициям'));
  return changes.length?'<span class="inner-change">'+join(changes)+'</span>':'';
 }
 function sectionRow(x,k){
  const goods=k==='mat',open=shownKey('group:'+k+':'+x.id);
  const p=goods?x.parts:x.work,items=goods?x.goods:x.jobs;
  const label=arrow(open)+'<span>'+(goods?'Материалы':'Работы')+'</span><span class="count">'+items.length+'</span>';
  const id=k+'-'+x.id;
  const team=[...new Set(x.jobs.flatMap(w=>w.team))].join(', ');
  const tools=goods?'':`<div class="staff row-actions"><span>Команда <b>${esc(team||'не назначена')}</b></span>
    ${catalogHref?'<a data-fin-open-catalog href="'+esc(catalogHref)+'" class="detail-link">Каталог работ</a>':''}</div>`;
  if(!items.length)return item(goods?'Материалы':'Работы',cash(p),'twig inactive',p.some(n=>n)?
    'Построчная детализация недоступна':goods?'Материалов нет':'Работ нет')+tools;
  return item(label,cash(p),'twig '+(open?'on':''),open?'':hiddenChanges(x,k),x.workPending,
   {action:'group:'+k+':'+x.id,extra:target(open,id)})+
   children(id,open,open?chart(x,k)+tools+entries(x,k):'','sub-content');
 }
 function work(x,depth){
  const id='work-'+x.id,open=shownKey('branch:'+x.id);
  const main=item(arrow(open)+'<span>Работы и материалы</span>',cash(x.laborSum),depth+' work-sum can-expand'+(open?' on':''),
   open?'':hiddenChanges(x),x.workPending,{action:'branch:'+x.id,extra:target(open,id)});
  const adjustment=x.adjustment?item('Корректировка плана заявки',cash(x.adjustment),'twig',
    'План заявки исключает повторный учёт перенесённого остатка. В деталях показана вся смета задания.'):'';
  const transfer=x.related?.map(t=>'<div class="transfer-extra">'+taskLink(t.id,t.number,
   (t.from?'Остаток из задания ':'Остаток передан в задание ')+taskNo(t.id,t.number))+'</div>').join('')||'';
  return main+transfer+children(id,open,open?(shownKey('group:jobs:'+x.id)||shownKey('group:mat:'+x.id)?'':chart(x,null))+sectionRow(x,'jobs')+sectionRow(x,'mat')+adjustment:'','tree-section');
 }


 function routeFacts(v,l){
  const c=l.circle;
  const source=({ors:'OpenRouteService',router:'По маршруту',manual:'Ручная правка',haversine:'По прямой'})[c.route_source]||'По плану';
  const path=`<div class="trip-steps"><span>${esc(v.base)}</span><span class="leg"></span><strong>${esc(c.client_name||c.task_title||'Объект')}</strong><span class="leg"></span><span>${esc(v.base)}</span></div>`;
  const work=(c.works||[]).filter(w=>w.selected||c.work_ids?.includes(w.id)).map(w=>w.title);
  return `<div class="cr-pair"><div class="cr-main"><div class="cr-title"><strong>Круг ${esc(c.ordinal??'')} · Задание ${esc(taskNo(l.tid,l.number))}</strong>${tag(source,c.route_needs_review?'wait':'')}</div>${path}
    <div class="cr-caption">${c.router_km!=null?'Расчёт маршрута · '+units(c.router_km)+'. ':''}В плане круга · ${units(l.circleKm)} туда и обратно.${c.route_needs_review?' Маршрут нужно проверить.':''}</div>
    <div class="cr-timeline">В пути · ${duration(c.drive_hours)}. На объекте · ${duration(c.work_hours)}. Всего по графику · <b>${duration(c.duration_hours)}</b></div>
    ${work.length?'<div class="cr-caption">'+esc(join(work))+'</div>':''}</div>
    <div class="cr-main"><div class="cr-title"><strong>${unit.hideMoney?'Доли задания':'Как распределён расход'}</strong></div>
    <div class="basis"><span>По пробегу</span><b>${decimal(l.circleKm)} из ${units(v.circleKm)}</b><strong>${pct(l.share)}</strong></div>
    <div class="basis"><span>По времени</span><b>${duration(c.duration_hours)} из ${duration(v.duration)}</b><strong>${pct(l.timeShare)}</strong></div>
    ${unit.hideMoney?'':'<p>Дорогу распределяем по пробегу, суточные и проживание — по длительности кругов.</p>'}
    <p>Доля маршрута машины · ${units(l.km[0])} по плану${l.km[1]!=null?', '+units(l.km[1])+' по факту':''}.</p></div></div>`;
 }
 function formulae(v,l){
  const c=l.circle;
  const rates=[c.rates?.km_rate,c.rates?.day_rate,c.rates?.night_rate];
  const prices=travel.map(([,label],i)=>{
   const n=l.articles[i][0],rate=num(rates[i]);
   if(n==null||(!n&&i))return '';
   const qty=i===0?units(c.route_km):decimal(c.people_count)+' чел. × '+decimal(i===1?c.days:c.nights)+(i===1?' дн.':' ноч.');
   return `<span>${label} · ${rate==null?'':qty+' × '+amount(Math.round(rate*100))+' = '}${money(n)}</span>`;
  }).join('');
  const deltas=l.articles.map((a,i)=>{
   const d=difference(a);
   return d?`<span>Поправка · ${travel[i][1].toLowerCase()} · ${pct(i?l.timeShare:l.share)} · ${signed(d)} ${coin}</span>`:'';
  }).join('');
  const income=`<div class="cr-f"><b>Приход по кругу</b>${prices}
   ${!l.accepted?'<span>Факт появится после сверки GPS.</span>':deltas+'<span>Факт · <b>'+money(l.values[1])+'</b></span>'}
   ${v.incomeDeltaReason?'<span>Причина · '+esc(v.incomeDeltaReason)+'</span>':''}</div>`;
  const costs=[0,1].filter(i=>i===0||l.accepted).map(i=>{
   const rate=num((i?v.factRates:v.rates)?.km_cost);
   const dist=v.km[i];
   const calc=rate==null||dist==null||l.share==null?'':units(dist)+' × '+amount(Math.round(rate*100))+' × '+pct(l.share)+' ≈ ';
   return `<span>${i?'Факт':'План'} · дорога · ${calc}${money(l.articles[0][i+2])}</span>`;
  }).join('');
  const rest=travel.slice(1).map(([,label],i)=>{
   const a=l.articles[i+1];
   return `<span>${label} · ${pct(l.timeShare)} времени · ${money(a[2])}${l.accepted?' / '+money(a[3]):''}</span>`;
  }).join('');
  return `<div class="cr-pair calc-pair">${income}<div class="cr-f"><b>Расход задания</b>${costs+rest}</div></div>`;
 }
 function circleBody(row){
  const v=route?unit:routes.get(row.id);
  const part=v?.links?.find(r=>r.tid===row.tid);
  // В карточках заявки и задания даже при загрузке маршрута сохраняем
  // долю и статьи из fin_task_economics_view, в том числе из закрытия.
  const l=route?row:{...part,...row,number:part?.number};
  const link=route?taskLink(l.tid,l.number,'Задание '+taskNo(l.tid,l.number)+(l.title?' · '+l.title:'')):
   tripLink(row,row.tid,'Открыть выезд '+tripNo(row.id,row.number));
  const facts=part?routeFacts(v,l):v?.error?note('Детали маршрута недоступны.')+btn('retryTrip:'+l.id,'Повторить','detail-link'):
   v?note('В текущем плане круг отсутствует.'):note('Загружаем маршрут…');
  const rows=travel.map(([,label],i)=>[label,...cash(l.articles[i])]).concat([['Итого по кругу',...cash(l.values)]]);
  const mathBody=unit.hideMoney?'':`<div class="route-grade">${keys(metricName+' · '+coin)+math(rows)}</div>${part?formulae(v,l):''}`;
  let jobLink='';
  if(route&&l.jobId)jobLink=`<a class="detail-link" href="#/job/${encodeURIComponent(l.jobId)}/estimate" data-fin-open-job="${esc(l.jobId)}">Заявка ${esc(jobCode({id:l.jobId,number:l.jobNumber}))}</a>`;
  return `<section class="circle-body">${facts+mathBody}<div class="cr-jump">${link+jobLink}${!route&&canReview(row)&&options.onOpenGps?gps(row):''}</div></section>`;
 }
 function circle(row,single=false){
  const key=row.id+':'+row.tid,open=shownKey('circle:'+key),id='circle-'+key;
  const v=route?unit:routes.get(row.id);
  const part=v?.links?.find(l=>l.tid===row.tid);
  const line=route?join(['Круг '+(row.circle.ordinal??''),'Задание '+taskNo(row.tid,row.number)]):single?'Транспорт':'Выезд '+tripNo(row.id,row.number);
  const focus=state.focus===key;
  const sub=route?join([row.jobNumber==null&&!row.jobId?'':'Заявка '+jobCode({id:row.jobId,number:row.jobNumber}),row.circle.client_name,row.title,
    units(row.circleKm)+(unit.hideMoney?'':' к выставлению')]):
    join([v?.vehicle||unit.trips?.find(t=>t.id===row.id)?.vehicle,part?.share!=null?'доля пробега '+pct(part.share):'',
    'круг '+units(row.circleKm),'доля маршрута '+units(row.km[1]??row.km[0])]);
  const extra=route?`<span class="pct-note">${pct(row.share)} пробега · ${pct(row.timeShare)} времени</span>`:travelStatus(row);
  const caption=hint(sub)+extra+(focus?'<span class="from-here">Выбранная доля</span>':'');
  const style=(route?'alloc':single?(job?'part':'component')+' single':'detail ride-detail')+(open?' on':'')+(focus?' source':'');
  const label=arrow(open)+'<span>'+esc(line)+'</span>';
  const triggerKey='circle:'+key;
  const header=unit.hideMoney?btn(triggerKey,'<span>'+label+'</span><small>'+caption+'</small>','read-circle',target(open,id)):
    single?item(btn(triggerKey,label,'u-open',target(open,id)),cash(row.values),style,
     tripLink(row,row.tid)+caption+over(row.values),!row.accepted):
    item(label,cash(row.values),style+' can-expand',caption+over(row.values),!row.accepted,
      {action:triggerKey,extra:target(open,id)});
  return header+children(id,open,open?circleBody(row):'');
 }
 function transport(x,depth){
  const n=x.links.length;
  if(!n)return item('Транспорт',[null,null],depth+' depot',x.depot?'В депо · без выездов':'Выездов нет');
  if(n===1)return circle(x.links[0],true);
  const show=n<=2||shownKey('expand:'+x.id);
  const id='trips-'+x.id;
  const meta=hint('Выездов · '+n)+(x.unaccepted?tag('Не принято · '+x.unaccepted,'wait'):'')+over(x.transport,x.unaccepted);
  return item(n>2?arrow(show)+'<span>Транспорт</span>':'Транспорт',cash(x.transport),depth+' many'+(n>2?' can-expand':''),
    meta,!!x.unaccepted,n<=2?{}:{action:'expand:'+x.id,extra:target(show,id)})+
    children(id,show,show?x.links.map(l=>circle(l)).join(''):'');
 }
 const collapse=toggleAllButtons('data-tree');
 function allocation(){
  const shown=unit.hideMoney;
  const context=`<div class="trip-context"><div class="cr-description"><strong>Как построены круги</strong>
    <span>Круг — расчётный путь от базы до одного объекта и обратно. Пробег машины учитывается отдельно.</span></div>
    <div class="distances"><span>${shown?'Сумма кругов':'К выставлению'}<b>${units(unit.circleKm)}</b></span>
    <span>План машины<b>${units(unit.km[0])}</b></span><span>Пробег по GPS<b>${units(unit.km[1])}</b></span></div>
    ${options.path?.length?'<div class="real-path"><b>План машины</b>'+esc(options.path.join(' → '))+'</div>':''}</div>`;
  return `<section id="${uid}composition" class="pf-box u-break"><div class="u-cap"><h2>${shown?'Круги заданий':'Распределение транспорта по заданиям'}</h2>${collapse}</div>
    ${context}${shown?'':keys(metricName+' · '+coin)}${unit.links.map(l=>circle(l)).join('')||note('В выезде пока нет активных кругов.')}</section>`;
 }


 function composition(){
  if(route)return allocation();
  const branch=x=>work(x,job?'part':'component')+transport(x,job?'part':'component');
  const inside=job?tasks.map(t=>{
   const x=details.get(t.id),ready=x&&!x.error;
   const side=tag(t.stage.label,t.closed?'ok':t.stage.tone?'wait':'')+over(t.values,!ready||x.partial||x.adjustment);
   const title=taskLink(t.id,t.number)+`<span class="u-wide">${esc(t.title)}</span><span class="u-desk-stage">${side}</span>`;
   const subtitle=`<span class="u-small">${esc(t.title)}</span><span class="u-mobile-stage">${side}</span>
    <span class="hours-hint">Труд · ${decimal(t.hours[0])} / ${decimal(t.hours[1])} чел·ч</span>`;
   const parent=item(title,cash(t.values),'parent',subtitle,ready?x.partial:!t.closed);
   const body=ready?branch({...x,related:[...(x.related||[]),...(t.related||[])]}):x?.error?note('Состав задания недоступен.')+btn('retryTask:'+t.id,'Повторить','detail-link'):
    '<div class="note" role="status" data-pf-pending="'+esc(t.id)+'">Загружаем состав задания…</div>';
   return `<section class="u-task" aria-label="Задание ${esc(taskNo(t.id,t.number))}">${parent}<div class="pf-children">${body}</div></section>`;
  }).join(''):branch(unit);
  return `<section id="${uid}composition" class="pf-box u-break"><div class="u-cap"><h2>${job?'Задания заявки':'Состав задания'}</h2>
   ${job?'<span class="count">'+tasks.length+'</span>':''}${collapse}</div>${keys(metricName+' · '+coin)}${inside}</section>`;
 }
 function more(key,title,body,sub=''){
  const show=shownKey('more:'+key);
  return `<section class="pf-box u-extra">${btn('more:'+key,arrow(show)+'<b>'+title+'</b>'+(sub?'<span class="subtle">'+sub+'</span>':''),'details-head',target(show,key))}${children(key,show,show?body():'')}</section>`;
 }
 function physical(){
  const rows=route?[unit.rows[0],unit.days,unit.nights]:job?unit.rows.slice(0,2):unit.rows;
  const body=keys('Показатель')+rows.map(r=>item(esc(r.label)+(r.unit==='дн.'||r.unit==='ноч.'?'':', '+esc(r.unit)),[r.plan,r.fact],
   'physical','',r.partial,{fmt:decimal,fmtDiff:numDiff,percent:true})).join('');
  const h=unit.hours;
  return body+(order?`<div class="staff amounts"><span>Присутствие <b>${finSpan(h.presence)}</b></span>
   <span>Распределено <b>${finSpan(h.distributed)}</b></span>
   <span>Остаток <b class="${Number(h.remainder)?'accent':''}">${finSpan(h.remainder)}</b></span></div>`:'');
 }
 function articles(){
  const rows=unit.articles.map((values,i)=>[route?travel[i][1]:sections[i],values,
   route?!unit.accepted:i===2?(unit.tripPending||unit.unaccepted):unit.workPending]);
  return labels.map((k,m)=>keys(k+' · '+coin)+math(rows.map(([name,a,p])=>[name,...measure(a,m),amount,p])
    .concat([['Итого',...measure(unit.values,m),amount,pending]]))).join('');
 }
 function byRide(){
  if(!trips.length)return note('Выездов по заявке нет.');
  const mine=new Set(tasks.map(t=>t.id));
  return note('Показаны доли заданий этой заявки. Суммы уже входят в общий итог.')+trips.map(t=>{
   const v=routes.get(t.id);
   const links=v?.links?.filter(l=>mine.has(l.tid))||[];
   const share=plus(links.map(l=>l.share));
   return `<div class="share-head">${tripLink(t,links.length===1?links[0].tid:'')}<span>${esc(t.vehicle)}</span>${travelStatus(t)}
     ${share==null?'':'<span>Доля пробега · '+pct(share)+'</span>'}</div>${keys('Показатель')+
     math([['Доля пробега, км',...t.km,decimal],...labels.map((s,i)=>[s+', '+coin,...measure(t.values,i)])])}`;
  }).join('');
 }
 const account=order&&unit.hours.remainder>0?'Осталось '+finSpan(unit.hours.remainder):'';
 const volume=()=>more('volume',route?'Пробег и время выезда':'Трудозатраты и пробег',physical,account);
 let content;
 if(job&&!tasks.length)content='<section class="pf-box"><div class="u-cap"><h2>Итоги заявки</h2></div>'+note('План и факт появятся после добавления заданий.')+'</section>';
 else if(unit.hideMoney)content=volume()+(route?tripFieldWork(unit,options.tracks?.get(unit.id)):'')+allocation();
 else content=top()+composition()+volume()+more('articles','Сводка по статьям',articles)+(job?more('rides','Выезды заявки',byRide,String(trips.length)):'');
 return `<div class="pf-tree"><div class="u-area" style="--field:'${metricName}'">${content}</div></div>`;
}
