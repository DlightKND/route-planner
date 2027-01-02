import { finEsc } from './format.js';
import { finOperationId, parseFinError } from './errors.js';

import {entityCode} from '../entity-codes.js';
// Read the dependency list on demand. A stale dialog cannot reopen any
// additional documents, and opening or dismissing it makes no changes.
export async function openTripReopen({db,tripId,doc=document,current=()=>true}) {
  const {data:preview,error}=await db.rpc('fin_trip_reopen_preview',{p_trip_id:tripId});
  if(error)throw error;
  if(!current())return false;
  if(preview?.trip_id!==tripId||!preview.review_version||!Array.isArray(preview.tasks)||!Array.isArray(preview.jobs))
    throw Error('Не удалось проверить связанные документы. Обновите выезд.');
  const {jobs,tasks}=preview;
  const number=(kind,entry)=>finEsc(entityCode(kind,{id:entry.id??entry.trip_id,number:entry.number}));
  const blocked=tasks.find(t=>!t.closed||t.status==='cancelled');
  const dialog=doc.createElement('dialog');
  dialog.className='fin-accept-dialog';
  dialog.setAttribute('data-fin-surface','');
  dialog.setAttribute('aria-labelledby','finReopenTitle');
  dialog.innerHTML=`<div class="modal-head"><h3 id="finReopenTitle">Вернуть выезд ${number('trip',preview)} на проверку?</h3></div>
    <p>Трек, пробег и решения по стоянкам сохранятся. Часы присутствия и расходы пересчитаются при повторной приёмке.</p>
    ${preview.has_work?'<p>Часы, внесённые по работам, сохранятся. После приёмки сверьте их с новым временем присутствия.</p>':''}
    ${blocked?`<p class="fin-alert" role="alert">Сначала проверьте статус задания ${number('order',blocked)} в его карточке.</p>`:`
    ${tasks.length?`<section class="fin-card" data-reopen-links>
      <strong>Связанные документы тоже откроются</strong>
      <ul>${tasks.map(t=>`<li>Задание ${number('order',t)} вернётся на проверку.</li>`).join('')}
        ${jobs.map(j=>`<li>${j.status==='cancelled'?'<strong>Отменённая заявка</strong>':'Закрытая заявка'} ${number('job',j)} вернётся в работу.</li>`).join('')}</ul>
      <label class="fin-accept-zero"><input type="checkbox" required data-reopen-links-ok> Подтверждаю возврат перечисленных документов</label>
    </section>`:''}
    <label class="fin-field"><span>Причина возврата</span>
      <textarea data-reopen-reason rows="2" minlength="5" maxlength="1000" required placeholder="Например, уточнить время на объекте"></textarea>
    </label>`}
    <p role="alert" class="fin-alert fin-alert-error" data-reopen-error hidden></p>
    <div class="modal-actions"><button type="button" class="fin-btn fin-btn-secondary" data-reopen-cancel>Отмена</button>
    ${blocked?'':'<button type="button" class="fin-btn fin-btn-primary" data-reopen-confirm disabled>Вернуть на проверку</button>'}</div>`;
  return new Promise(resolve=>{
    const reason=dialog.querySelector('[data-reopen-reason]');
    const check=dialog.querySelector('[data-reopen-links-ok]');
    const confirm=dialog.querySelector('[data-reopen-confirm]');
    const cancel=dialog.querySelector('[data-reopen-cancel]');
    const warning=dialog.querySelector('[data-reopen-error]');
    let saving=false,stale=false,operation=null,submittedReason='';
    const update=()=>{
      if(confirm)confirm.disabled=saving||stale||reason.value.trim().length<5||!!(check&&!check.checked);
      cancel.disabled=saving;
      if(reason)reason.disabled=saving;
      if(check)check.disabled=saving;
    };
    const close=value=>{dialog.close?.();dialog.remove();resolve(value);};
    cancel.onclick=()=>{if(!saving)close(false);};
    dialog.oncancel=e=>{e.preventDefault();if(!saving)close(false);};
    dialog.oninput=update;
    if(confirm)confirm.onclick=async()=>{
      if(saving||confirm.disabled)return;
      if(!current()){close(false);return;}
      const text=reason.value.trim();
      if(text!==submittedReason){operation=finOperationId('trip-reopen');submittedReason=text;}
      saving=true;update();warning.hidden=true;
      try{
        const {data,error}=await db.rpc('fin_trip_reopen',{p_operation_id:operation,p_trip_id:tripId,p_reason:text,p_expected:preview});
        if(error)throw error;
        if(data?.trip_id!==tripId||data.status!=='finished')throw Error('Проверьте статус выезда после обновления.');
        close(true);
      }catch(err){
        stale=['PT409','40001'].includes(err.code);
        warning.textContent=parseFinError(err).message;warning.hidden=false;
        saving=false;update();
      }
    };
    doc.body.append(dialog);
    dialog.showModal();
    (reason||cancel).focus();
  });
}
