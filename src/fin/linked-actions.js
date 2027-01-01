import {esc} from './plan-fact-ui.js';
import {finOperationId} from './errors.js';

import {jobCode,orderCode,tripCode} from '../entity-codes.js';
export const amount = n => n == null ? '—' : Number(n).toLocaleString('ru-RU',{maximumFractionDigits:2});
export const when = v => v ? new Date(v).toLocaleString('ru-RU',{dateStyle:'short',timeStyle:'short',timeZone:'Europe/Kyiv'}) : '—';
const statuses={open:'Открыта',planned:'Запланирована',draft:'Черновик',assigned:'Назначено',in_progress:'В работе',paused:'Приостановлено',review:'На приёмке',completed:'Закрыто',done:'Закрыта',cancelled:'Отменено'};

// Native modal focus trap and Escape. A write in flight cannot be dismissed.
export function workflowDialog(title,body,ok='',setup=()=>{},submit=()=>true){
 return new Promise(resolve=>{
  const d=document.createElement('dialog');
  d.className='linked-modal';d.setAttribute('aria-label',title);
  d.innerHTML=`<form><header><h2>${esc(title)}</h2><button class="btn" type="button" data-dismiss aria-label="Закрыть">×</button></header>
   <div class="linked-body">${body}</div><div role="alert" hidden></div>
   <footer><button class="btn" type="button" data-dismiss>${ok?'Отмена':'Закрыть'}</button>${ok?`<button class="btn amber" type="submit">${esc(ok)}</button>`:''}</footer></form>`;
  document.body.append(d);
  let result=null, busy=false;
  d.oncancel=e=>{if(busy)e.preventDefault();};
  d.onclose=()=>{d.remove();resolve(result);};
  d.querySelectorAll('[data-dismiss]').forEach(b=>b.onclick=()=>{if(!busy)d.close();});
  const go=d.querySelector('[type=submit]');
  d.querySelector('form').onsubmit=async e=>{
   e.preventDefault();if(busy||!go||go.disabled)return;
   busy=true;go.disabled=true;
   try{result=await submit(d);d.close();}
   catch(err){const box=d.querySelector('[role=alert]');box.hidden=false;box.textContent=err.message||'Не удалось сохранить';}
   finally{busy=false;go.disabled=false;}
  };
  setup(d,go);d.showModal();
 });
}

export async function planLaunch(db,id,expected=null){
 const {data:v,error}=await db.rpc('fin_launch_group',{p_trip:id});
 if(error)throw error;
 if(!v?.token)throw Error('Не удалось проверить состав выезда');
 if(expected!=null&&v.revision!=null&&expected!==v.revision)throw Error('План изменён. Обновите карточку выезда');
 if(!v.tasks.length&&!v.departed)return {unlinked:true};
 const rows=v.jobs.map(j=>`<section><div class="linked-line"><b>Заявка ${esc(jobCode(j))}</b><span>${statuses[j.status]}${j.status==='in_progress'?'':' → В работе'}</span></div>
 ${v.tasks.filter(t=>t.job_id===j.id).map(t=>`<div class="linked-line"><div><b>${esc(orderCode(t))} · ${esc(t.title)}</b>
 ${t.lead?`<small>${esc(t.person)}</small>`:`<select aria-label="Ответственный за задание ${esc(orderCode(t))}" required data-lead="${esc(t.id)}"><option value="">Выберите ответственного</option>${v.crew.map(p=>`<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select>`}</div>
 <span>${statuses[t.status]}${t.status==='draft'?' → Назначено':''}${t.status==='in_progress'?'':' → В работе'}</span></div>`).join('')}
 ${j.other?.length?`<small>Без изменений · ${j.other.map(n=>esc(orderCode(n))).join(', ')}</small>`:''}</section>`).join('');
 const body=`<p>${v.departed?'GPS · выезд с базы '+when(v.departed)+'. Согласуйте фактическое время старта.':'При запуске зафиксируем план работ и стоимость дороги.'} Часы инженерам не начисляются.</p>
 ${rows}${v.problems.map(p=>`<p class="linked-warning">${esc(p)}</p>`).join('')}
 ${v.needs_reason?'<label>Причина вмешательства<input name="reason" minlength="5" maxlength="1000" required></label>':''}
 <label class="linked-check"><input type="checkbox" required>Подтверждаю автомобиль · ${esc(v.vehicle||'не выбран')}${v.departed?' и время старта':''}</label>`;
 const label='Запустить выезд'+(v.count?' и '+v.count+' '+(v.count===1?'задание':v.count>=2&&v.count<=4?'задания':'заданий'):'');
 return workflowDialog('Состав выезда '+tripCode({id,number:v.number}),body,label,(d,go)=>{go.disabled=v.problems.length>0;},d=>({
   p_trip:id,p_token:v.token,p_reason:d.querySelector('[name=reason]')?.value.trim()||'',
   p_assignments:Object.fromEntries([...d.querySelectorAll('[data-lead]')].map(e=>[e.dataset.lead,e.value])),
   p_operation_id:finOperationId('launch-group')
 }));
}

export async function changePrice(db,args){
 const terms={revision:args.p_revision,warranty:args.p_warranty,payer_profile_id:args.p_payer_profile_id,
  special_rate:args.p_special_rate,reason:args.p_reason};
 const base={p_job:args.p_scope_id,p_terms:terms};
 const {data:v,error}=await db.rpc('fin_price_change',base);
 if(error)throw error;
 if(!v?.token)throw Error('Не удалось получить расчёт');
 const commit=async(mode,reason)=>{
   const response=await db.rpc('fin_price_change',{...base,p_terms:{...terms,reason},p_mode:mode,p_token:v.token,p_operation_id:args.p_operation_id});
   if(response.error)throw response.error;
   return response;
 };
 if(!v.locked)return commit('planned',terms.reason);
 const option=(mode,title)=>`<label class="linked-check"><input type="radio" name="mode" value="${mode}" ${mode==='planned'?'checked':''}><span>${title}</span><b>${amount(v[mode].total)} грн</b><small>${v[mode].total>v.before.total?'+':''}${amount(v[mode].total-v.before.total)}</small></label>`;
 const body=`<p>Часть плана зафиксирована. Текущий приход <b>${amount(v.before.total)} грн</b>. Исходный план и принятый факт сохранятся.</p>
 ${option('planned','Только запланированное')}${option('started','Включить начатое')}
 <label hidden data-why>Причина перепланирования<input name="reason" minlength="5" maxlength="300" placeholder="Что согласовано с клиентом"></label>
 <table><thead><tr><th>Состав плана, грн</th><th>Сейчас</th><th>Будет</th></tr></thead><tbody></tbody></table>
 <small>Гарантия, индивидуальные ставки и принятые позиции сохраняются. Для частично принятых работ изменится только остаток.</small>`;
 return workflowDialog('Изменение тарифа заявки',body,'Применить тариф',d=>{
  const update=()=>{
   const mode=d.querySelector(':checked').value,why=d.querySelector('[data-why]');
   why.hidden=mode!=='started';why.querySelector('input').required=!why.hidden;
   const after=new Map(v[mode].rows.map(r=>[r.key,r.amount]));
   d.querySelector('tbody').innerHTML=v.before.rows.map(r=>`<tr><td>${esc(r.label)}${r.qty!=null?`<small>${amount(r.qty)} ${esc(r.unit)}</small>`:''}</td><td>${amount(r.amount)}</td><td class="${after.get(r.key)!==r.amount?'linked-delta':''}">${amount(after.get(r.key))}</td></tr>`).join('');
  };
  d.onchange=update;update();
 },d=>{const mode=d.querySelector(':checked').value;return commit(mode,mode==='started'?d.querySelector('[name=reason]').value.trim():terms.reason);});
}

export function versionLog(v){
 const line=plan=>plan?.income!=null&&plan?.cost!=null?'Приход '+amount(plan.income)+' · Расход '+amount(plan.cost)+' · Результат '+amount(plan.income-plan.cost)+' грн':'';
 return workflowDialog('История плана',v.history.map(h=>`<section><b>Версия ${esc(h.version??h.plan_version)} · ${when(h.at||h.created_at)}</b>
 <p>${esc([h.by||h.created_by_name,h.reason].filter(Boolean).join(' · '))}</p>${h.previous?`<small>До изменения · ${line(h.previous)}</small>`:''}
 <div>${line(h.plan)}</div></section>`).join(''));
}
