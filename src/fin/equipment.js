import {esc} from './plan-fact-ui.js';
import {amount,when,workflowDialog} from './linked-actions.js';

import {entityCode,orderCode} from '../entity-codes.js';
const qty=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:3});
const hours=n=>qty.format(n)+' чел·ч';
export const machineIds=j=>j?.equipment_ids??(j?.equipment_id?[j.equipment_id]:[]);
const machineLabel=e=>[e.model,e.serial,e.clients?.name].filter(Boolean).join(' · ')||'Без модели';
const groupBy=(rows,key)=>{
 const groups=new Map();
 for(const row of rows){
  const k=row[key];
  if(!groups.has(k))groups.set(k,[]);
  groups.get(k).push(row);
 }
 return [...groups.values()];
};
function choices(rows,selected=[],single=false){
 return rows.map(e=>`<label class="linked-check"><input type="${single?'radio':'checkbox'}" name="machine" value="${esc(e.id)}" ${selected.includes(e.id)?'checked':''}><span>${esc(machineLabel(e))}</span></label>`).join('')||'<p>Добавьте технику этого объекта на странице клиента.</p>';
}
function picked(d){
 const ids=Array.from(d.querySelectorAll('[name=machine]:checked'),el=>el.value);
 if(!ids.length)throw Error('Выберите технику');
 return ids;
}
export function bindJobPicker(select,button){
 function sync(){
  const chosen=Array.from(select.selectedOptions,o=>o.text);
  button.textContent=chosen.join(' · ')||'Укажите технику';
  button.disabled=select.disabled;
 }
 button.onclick=async()=>{
   const rows=Array.from(select.options,o=>({id:o.value,model:o.text}));
   const ids=await workflowDialog('Техника заявки',choices(rows,Array.from(select.selectedOptions,o=>o.value)),'Применить',undefined,picked);
   if(!ids||select.disabled)return;
   for(const opt of select.options)opt.selected=ids.includes(opt.value);
   sync();
   select.dispatchEvent(new window.Event('change',{bubbles:true}));
 };
 return sync;
}
const remaining=rows=>rows.filter(w=>['pool','extra'].includes(w.status));
const parts=w=>(w.materials||[]).map(m=>esc(m.title)+' · '+qty.format(m.qty)+' '+esc(m.unit)).join(', ');
function line(w){
 return `<div class="eq-line"><div><b>${esc(w.title)}</b> · ${esc(orderCode({id:w.task,number:w.number}))}
 <small>${hours(w.hours)} · ${w.crew} чел. × ${qty.format(w.hours/w.crew)} ч${w.status==='extra'?' · Переоценка объёма':''}</small>
 ${parts(w)?'<small>'+parts(w)+'</small>':''}</div>
 ${w.income!=null?`<div><b>${amount(w.income)} грн</b><small>${amount(w.rate)} грн/чел·ч</small></div>`:''}</div>`;
}
const list=rows=>groupBy(rows,'equipment_id').map(items=>`<section><h3>${esc(items[0].machine||'Укажите технику')}</h3>${items.map(line).join('')}</section>`).join('');
export async function confirmBalances(db,id,status='done'){
 const {data,error}=await db.rpc('fin_carry_list',{p_job_id:id});
 if(error)throw error;
 const rows=data?.items||[];
 if(!rows.length)return {};
 const cancel=status==='cancelled';
 return workflowDialog(cancel?'Отменить заявку и списать остатки?':'Закрыть заявку и списать остатки?',list(rows)+
  '<label>Общая причина списания<input name="reason" required maxlength="1000"></label>',cancel?'Отменить и списать':'Закрыть и списать',undefined,d=>{
   const reason=d.querySelector('[name=reason]').value.trim();
   if(!reason)throw Error('Укажите причину списания');
   return {writeoff_reason:reason,writeoff_ids:rows.map(w=>w.source)};
 });
}
export function orderMachines(root,db,job,machines){
 if(!root)return;
 const ids=machineIds(job),rows=machines.filter(e=>ids.includes(e.id));
 root.innerHTML=!job?'':!ids.length?'<p class="hint">Сначала укажите технику заявки</p>':`<label>Техника задания<select id="orderMachine" required>${ids.length===1?'':'<option value="">Выберите технику</option>'}${ids.map(id=>{
  const e=rows.find(item=>item.id===id);
  return `<option value="${esc(id)}">${esc(e?machineLabel(e):job.equipment?.model||id)}</option>`;
 }).join('')}</select></label><div data-pending-work aria-live="polite"></div>`;
 const sel=root.querySelector('select');if(!sel)return;
 const preview=root.querySelector('[data-pending-work]');
 let items;
 const show=()=>{
   if(!items)return;
   const rows=items.filter(w=>w.equipment_id===sel.value);
   preview.innerHTML=rows.length?`<div class="eq-preview"><strong>В смету автоматически · ${rows.length}</strong>${rows.map(line).join('')}<small>Ставки исходных работ сохранятся. Из сметы работу можно вернуть в остаток.</small></div>`:'';
 };
 sel.onchange=show;
 Promise.resolve(db.rpc('fin_carry_list',{p_job_id:job.id})).then(({data,error})=>{
   if(!sel.isConnected)return;
   if(error)throw error;
   items=data?.items||[];show();
 }).catch(()=>{preview.textContent='Не удалось проверить остатки. При сохранении система проверит их повторно.';});
}
const states={plan:['Запланирована','purple'],active:['В работе','blue'],done:['Выполнена','green'],pool:['В остатке','orange'],extra:['Переоценка объёма','orange'],off:['Списана','gray']};
export function workTracker(rows,all){
 const groups=groupBy(rows,'equipment_id');
 return `<section class="eq-tracker"><div class="lf-line"><h3>Работы <span>${rows.length}</span></h3><small>В остатке · ${hours(remaining(rows).reduce((n,w)=>n+Number(w.hours),0))}</small></div>${groups.map(items=>{
 const parts=groupBy(items,'status');
 const bar=parts.map(p=>`<i class="lf-${states[p[0].status][1]}" style="flex:${p.length}"></i>`).join('');
 return `<div class="eq-machine"><b>${esc(items[0].machine||'Укажите технику')}</b>
 ${all?'':`<div class="lf-bar" aria-hidden="true">${bar}</div>`}
 ${(all?items.map(w=>[w]):parts).map(p=>{
 const w=p[0],[label,color]=states[w.status];
 return `<button type="button" class="lf-record" data-machine-work="${rows.indexOf(w)}" data-single="${all}">
 <span><i class="lf-dot lf-${color}"></i>${all?esc(w.title):label}${all?'<small>'+label+' · '+esc(orderCode({id:w.task,number:w.number}))+'</small>':''}</span><span>${hours(p.reduce((n,w)=>n+Number(w.hours),0))}${all?'':' · '+p.length+' раб.'}</span><strong>›</strong></button>`
 }).join('')}</div>`
 }).join('')}</section>`;
}
export async function inspectWorks(b,v,{db,id,open,refresh}){
 const w=v.machine_works[Number(b.dataset.machineWork)];
 const rows=b.dataset.single==='true'?[w]:v.machine_works.filter(r=>r.status===w.status&&r.equipment_id===w.equipment_id);
 const canWrite=v.money&&!['done','cancelled'].includes(v.status);
 const body=rows.map((row,i)=>`<section>${line(row)}
 ${row.history?.length?`<details><summary>История переходов</summary>${row.history.map(e=>`<p>${esc(e.note)}<small>${esc(e.actor)} · ${when(e.at)}</small></p>`).join('')}</details>`:''}
 <div class="linked-line"><button class="btn sm" data-order="${i}" type="button">Задание ${esc(orderCode(row))} →</button>${canWrite&&remaining([row]).length?`<button class="btn sm" data-off="${i}" type="button">Списать</button>`:''}</div></section>`).join('');
 const selected=await workflowDialog(w.machine+' · '+states[w.status][0],body,canWrite&&remaining(rows).length?'Новое задание':'',d=>{
   d.querySelectorAll('[data-order]').forEach(el=>el.onclick=()=>{d.close();open('tasks',rows[+el.dataset.order].task);});
   d.querySelectorAll('[data-off]').forEach(el=>el.onclick=async()=>{
     const item=rows[+el.dataset.off];
     const ok=await workflowDialog('Списать остаток?',line(item)+'<label>Причина списания<input required maxlength="1000"></label>','Списать',undefined,async dialog=>{
        const reason=dialog.querySelector('input').value.trim();
        if(!reason)throw Error('Введите причину');
        const {error}=await db.rpc('fin_carry_writeoff',{p_job_id:id,p_source:item.source,p_reason:reason});
        if(error)throw error;
        return true;
     });
     if(ok){d.close();refresh();}
   });
 });
 if(selected)open('newTask',w.equipment_id);
}
export async function assignMissing(db,row){
 let q=db.from('equipment').select('id,model,serial,clients(name)').is('deleted_at',null).order('model');
 if(row.client_id)q=q.eq('client_id',row.client_id);
 const {data,error}=await q;
 if(error)throw error;
 const task=row.kind==='order',eq=row.parent?data.filter(e=>row.choices?.includes(e.id)):data;
 return workflowDialog((task?'Задание':'Заявка')+' '+entityCode(row.kind,row),choices(eq,task&&eq.length===1?[eq[0].id]:[],task),'Привязать',undefined,async d=>{
   const {error}=await db.rpc('fin_machine_assign',{p_kind:row.kind,p_id:row.id,p_equipment_ids:picked(d)});
   if(error)throw error;
   return true;
 });
}
export function settlementFields(view){
 const rows=(view.works||[]).filter(w=>w.settlement);
 if(!rows.length)return '';
 return `<section class="eq-settle"><h3>Закрытие работ</h3><p>План и факт в чел·ч. Суммы по работам без дороги и материалов.</p>${rows.map(w=>{
 const s=w.settlement;
 return `<div class="eq-settle-row" data-settlement="${esc(w.id)}">
 <b>${esc(w.title)} · ${s.done?'Выполнена':'Не выполнена'}</b>
 <div class="eq-line"><span>План ${qty.format(s.plan)} · Факт ${qty.format(s.fact)}</span><span>Приход ${amount(s.income)} грн · Расход ${amount(s.cost)} грн</span></div>
 ${s.done?'':`<label>Остаток, чел·ч<input name="hours" type="number" required step="0.001" min="0.001" max="9999999" value="${s.remaining||''}"></label>
 <div data-extra hidden><b>Переоценка объёма</b><label>Кто оплачивает дополнительный объём<select name="payer"><option value="">Выберите вариант</option><option value="own">Доработка за свой счёт</option><option value="client">Согласовано с клиентом</option></select></label></div>
 <label data-why hidden>Причина изменения объёма<input name="change" maxlength="500"></label><small data-next></small>`}</div>`;
 }).join('')}</section>`;
}
export function wireSettlement(form,view){
 const read=()=>{
   const choices={};
   for(const el of form.querySelectorAll('[data-settlement]')){
     const id=el.dataset.settlement,s=view.works.find(w=>w.id===id).settlement;
     if(s.done)continue;
     const hoursInput=el.querySelector('[name=hours]'),payer=el.querySelector('[name=payer]'),reason=el.querySelector('[name=change]');
     const h=Number(hoursInput.value),base=Number(s.remaining),extra=h>base||base===0;
     el.querySelector('[data-extra]').hidden=!extra;
     payer.required=extra;
     const who=extra?payer.value:null;
     const explain=who==='client'||h<base;
     el.querySelector('[data-why]').hidden=!explain;
     reason.required=explain;reason.setCustomValidity(explain&&!reason.value.trim()?'Укажите причину':'');
     const left=Math.max(0,Number(s.price)-Number(s.income));
     const revenue=(h<base?Math.min(left,h*s.rate):left)+(who==='client'?(h-base)*s.rate:0);
     el.querySelector('[data-next]').textContent=h>0?extra&&!who?'Выберите, кто оплачивает доработку':'К переносу · '+hours(h)+' · '+amount(revenue)+' грн':'Введите объём для следующего задания';
     choices[id]={hours:h,base,payer:who,reason:explain?reason.value.trim():null};
   }
   return choices;
 };
 form.addEventListener('input',read);read();
 return read;
}
