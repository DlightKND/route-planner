// Деньги приходят из RPC готовыми. Для представления суммируем только
// однородные строки в копейках. null — неизвестное значение, включая факт.
export const num = n => n == null || n === '' || !Number.isFinite(+n) ? null : +n;
export const cents = n => num(n) == null ? null : Math.sign(n) * Math.round(Math.abs(n) * 100);
export const plus = xs => xs.every(x => x == null) ? null : xs.reduce((s,x) => s + (x ?? 0), 0);
export const sum = rows => [0,1,2,3].map(i => plus(rows.map(r => r[i])));
export const minus = (a,b) => a == null || b == null ? null : a - b;
export const money = (ip,ifac,cp,cf) => [ip,ifac,cp,cf].map(cents);
export const pair = (p,f,inc='income',cost='cost') => money(p?.[inc],f?.[inc],p?.[cost],f?.[cost]);
export const totals = a => money(a.planIncome,a.factIncome,a.planCost,a.factCost);
export const measure = (a,m) => m === 2 ? [minus(a[0],a[2]),minus(a[1],a[3])] : a.slice(2*m,2*m+2);
export const difference = ([p,f],partial=false) => partial || p==null || f==null ? null : Math.round((f-p)*10000)/10000;
export const labels = ['Приход','Расход','Результат'];
export const travel = [['km','Дорога'],['per_diem','Суточные'],['lodging','Проживание']];
export const sections = ['Работы','Материалы','Транспорт'];
export const overCost = a => difference(measure(a,1)) > 0;
export const fromBreakdown = b => b[0].rows.map((r,i) => money(r.plan,r.fact,b[1].rows[i].plan,b[1].rows[i].fact));
export const canReview = t => !t.accepted && ['finished','done'].includes(t.status);

// Время событий графика по заявке (fin_event_costs, этап 3а): часы людей по себестоимости часа.
// Прихода нет. Замера нет: закончившееся событие — факт «по графику» целиком, идущее и будущее — ещё план. null — событий нет.
export function officeCosts(data){
  const list=Array.isArray(data?.events)?data.events:[];
  if(!list.length)return null;
  const events=list.map(e=>{
    const hours=num(e.hours)??0,state=['done','now','ahead'].includes(e.state)?e.state:(num(e.past_hours)??0)>0?'done':'ahead',done=state==='done';
    return {id:e.id,jobId:e.job_id,jobNumber:e.job_number,kind:e.kind,title:e.title||'Событие',date:e.date,
      start:num(e.start_h),end:num(e.end_h),people:(e.people||[]).map(p=>p.name).filter(Boolean),
      state,hours:[hours,done?hours:null],values:money(0,done?0:null,e.plan_cost,done?e.fact_cost:null)};
  });
  const past=(num(data.fact?.hours)??0)>0;
  return {events,hours:[num(data.plan?.hours)??0,past?num(data.fact.hours):null],pending:(num(data.pending_hours)??0)>0.001,
    values:money(0,past?0:null,data.plan?.cost??0,past?data.fact?.cost??0:null)};
}
export const canAccept = t => !t.closed && t.status!=='cancelled' && (t.jobs
  ? t.jobs.some(w=>w.status!=='cancelled') && (t.depot||t.links.some(l=>l.accepted))
  : t.ready===true);

function jobItem(w) {
  // Для старых закрытий без раздельного labor_revenue вычитаем материалы
  // только там, где известна общая сумма. Не восстанавливаем цену из норм.
  const value = (side,k,part) => {
    const v=w[side];
    if(!v)return null;
    const direct=num(v[k==='income'?'labor_revenue':'labor_cost']);
    if(direct!=null)return direct;
    return minus(num(v[k]),num(v['materials_'+part]) ?? plus((w.materials||[]).map(m=>num(m[side]?.[part]))) ?? 0);
  };
  const values=money(value('plan','income','sale'),value('fact','income','sale'),
    value('plan','cost','cost'),value('fact','cost','cost'));
  return {id:w.work_id,title:w.title||'Работа',unit:'чел·ч',norm:num(w.norm_hours),
    team:w.team||[],people:w.fact_people||[],q:[num(w.plan?.man_hours),num(w.fact?.man_hours)],
    status:w.status,values,combined:pair(w.plan,w.fact)};
}

export function taskTree(model,view){
  const pf=view.plan_fact||{};
  const works=pf.works||[];
  const jobs=works.map((w,i)=>({...jobItem(w),key:w.work_id||String(i)}));
  const goods=works.flatMap((w,idx)=>(w.materials||[]).map((m,i)=>({
    key:(w.work_id||idx)+'-'+(m.id||m.material_id||i),idx,title:m.title||'Материал',unit:m.unit||'шт.',q:[num(m.plan?.qty),num(m.fact?.qty)],
    values:pair(m.plan,m.fact,'sale')
  })));
  const links=(pf.trips||[]).map(t=>({
    id:t.trip_id,tid:view.task_id,number:t.number,status:t.status,accepted:!!t.accepted,
    circleKm:num(t.circle_km),km:[num(t.plan?.km),num(t.fact?.km)],values:pair(t.plan,t.fact),
    articles:travel.map(([k])=>money(t.plan?.income_parts?.[k],t.fact?.income_parts?.[k],
      t.plan?.cost_parts?.[k],t.fact?.cost_parts?.[k]))
  }));
  const articles=fromBreakdown(model.breakdown);
  return {...model,level:'task',id:view.task_id,status:view.status,depot:!!view.is_depot,
    jobs,goods,links,articles,values:totals(model.totals),work:articles[0],parts:articles[1],
    workPending:!model.closed && (model.noFact>0 || Number(view.economics?.unfinished_works)>0),
    volumes:[model.rows[0].plan,model.rows[0].fact],laborSum:sum(articles.slice(0,2)),transport:articles[2]};
}

export function requestTree(model,view){
  const pf=view.plan_fact||{};
  const tasks=model.tasks.map((t,i)=>({...t,stage:t.status,status:pf.tasks[i].status,
    closed:!!pf.tasks[i].closed,ready:pf.tasks[i].can_accept===true,values:pair(pf.tasks[i].plan,pf.tasks[i].fact)}));
  const trips=model.trips.map((t,i)=>({...t,stage:t.status,status:pf.trips[i].status,
    accepted:!!pf.trips[i].accepted,values:pair(pf.trips[i].plan,pf.trips[i].fact)}));
  return {...model,level:'request',tasks,trips,id:view.job_id,values:totals(model.totals),
    articles:fromBreakdown(model.breakdown),workPending:!!pf.work_pending,tripPending:!!pf.trip_pending};
}

// Same ordering, weights, two-decimal rounding and largest-weight residual
// as fin.distance_share / fin.allocate_amount. Percentages are display only.
export function splitDistance(km,circles){
 if(!circles.length)return [];
 if(km==null)return circles.map(()=>null);
 let weights=circles.map(c=>Math.max(0,Math.round((num(c.route_km)||0)*100)));
 if(!weights.some(Boolean))weights=circles.map(c=>Math.max(0,Math.round((num(c.duration_hours)||0)*1000000)));
 if(!weights.some(Boolean))weights.fill(1);
 const total=weights.reduce((a,b)=>a+b,0),target=Math.round(km*100);
 const parts=weights.map(w=>Math.round(target*w/total));
 const best=weights.reduce((a,w,i)=>w>weights[a]?i:a,0);
 parts[best]+=target-parts.reduce((a,b)=>a+b,0);
 return parts.map(n=>n/100);
}

// Разбивка из fin.trip_split уже учитывает округление, ручные правки,
// долю пробега и долю времени. По процентам суммы заново не считаем.
export function tripTree(model,plan={},fact={}){
  const accepted=model.accepted;
  const splits=new Map((fact?.split||[]).map(s=>[s.task_id,s]));
  const circles=(plan?.circles||[]).filter(c=>c.state!=='cancelled');
  const tasks=(fact?.tasks||[]).map(t=>({...t,ready:!!accepted&&circles.some(c=>
    c.task_id===t.task_id&&c.works?.some(w=>w.status!=='cancelled'))}));
  const km=[model.rows[0].plan,model.rows[0].fact];
  const distances=km.map(n=>splitDistance(n,circles));
  const links=circles.map((c,i)=>{
    const r=model.allocation[i], s=accepted?splits.get(c.task_id):null;
    const articles=travel.map(([key])=>{
      const ip=cents(c.income?.[key]),delta=cents(s?.['income_delta_'+key]);
      return [ip,ip==null||!s||(delta==null&&Number(s.income_delta))?null:ip+(delta??0),
        cents(c.plan_cost_split?.[key]),cents(s?.['cost_'+key])];
    });
    return {id:plan.trip_id,tid:r.taskId,number:r.number,title:r.title,jobId:c.job_id,jobNumber:c.job_number,
      accepted,circle:c,circleKm:num(c.route_km),share:r.shareKm,timeShare:r.shareDuration,
      values:money(r.incomePlan,r.incomeFact,r.costPlan,r.costFact),articles,split:s,
      km:distances.map(parts=>parts[i])};
  });
  return {...model,level:'trip',id:plan?.trip_id??fact?.trip_id,partial:!accepted,km,links,tasks,
    values:totals(model.totals),articles:model.hideMoney?[]:fromBreakdown(model.breakdown.slice(1)),
    circleKm:plus(links.map(l=>l.circleKm)),duration:plus(links.map(l=>num(l.circle.duration_hours))),
    rates:plan?.cost_rates||{},factRates:fact?.rates||{},vehicle:plan?.vehicle_label||'',
    base:plan?.depot?.name||'База',planIncome:accepted?fact?.plan_income:plan?.plan_income,
    days:model.rows[1],nights:model.breakdown[0].rows[0],people:num(plan?.people_count??plan?.plan_cost?.people_count),
    factPeople:num(fact?.people_count),state:plan?.state};
}

// В составе заявки для переноса план уже очищен функцией fin.carry_net.
// Расхождение с карточкой задания показываем отдельной строкой под работами.
export function requestTask(summary,detail) {
  const transport=detail.transport;
  const laborSum=detail.laborSum.slice();
  for(const i of [0,2]){
    if(summary.values[i]!=null && transport[i]!=null)laborSum[i]=summary.values[i]-transport[i];
  }
  const adjustment=detail.laborSum.map((n,i)=>i%2?null:minus(laborSum[i],n));
  const adjusted=adjustment.some(n=>n!=null&&n!==0);
  return {...detail,laborSum,adjustment:adjusted?adjustment:null,values:summary.values,
    stage:summary.stage,title:summary.title,closed:summary.closed||detail.closed};
}
