import {orderCode,tripCode} from '../entity-codes.js';
// Завершение выезда (26.12.2026, п. 2 плана «Архитектура графика», Н4). Пока выезд не ушёл менеджеру,
// показываем его задания без результата и даём внести результат сразу. Завершить можно и так: тогда
// задания ждут в «Результат не внесён» в графике. Без таких заданий спрашиваем, как раньше.
const OPEN=new Set(['draft','assigned','in_progress','paused']),STARTED=new Set(['in_progress','paused']);
const STATUS={draft:'Черновик · работа не начата',assigned:'Назначено · работа не начата',in_progress:'В работе',paused:'Приостановлено'};
const form=(n,[one,few,many])=>{const a=n%10,b=n%100;return a===1&&b!==11?one:a>=2&&a<=4&&(b<12||b>14)?few:many;};

// Задания выезда без результата: сначала те, по которым результат можно внести сейчас.
export function tripFinishTasks(links){
  return (links||[]).map(l=>l?.service_orders||l).filter(o=>o?.id&&OPEN.has(o.status))
    .sort((a,b)=>Number(STARTED.has(b.status))-Number(STARTED.has(a.status))||(Number(a.number)||0)-(Number(b.number)||0));
}

export function tripFinishDialogHTML({trip,tasks,question,esc}){
  const n=tasks.length,title=trip?.code||trip?.number!=null?`Завершить выезд ${esc(tripCode(trip))}?`:'Завершить выезд?';
  return `<div class="entity-dialog-head"><h3 id="tripFinishTitle">${title}</h3><form method="dialog"><button class="btn" aria-label="Закрыть">×</button></form></div>`
   +`<div class="entity-dialog-body trip-finish"><p class="trip-finish-lead">${esc(question)}</p>`
   +`<h4 class="trip-finish-head">Без результата — ${n} ${form(n,['задание','задания','заданий'])}</h4>`
   +`<ul class="trip-finish-tasks">${tasks.map(o=>`<li class="trip-finish-task" data-status="${esc(o.status)}"><span><b>${esc(orderCode(o))} · ${esc(o.title||'Задание')}</b><small>${esc(STATUS[o.status]||o.status)}</small></span>${STARTED.has(o.status)?`<button type="button" class="btn" data-finish-result="${esc(o.id)}">Внести результат</button>`:''}</li>`).join('')}</ul>`
   +`<p class="hint trip-finish-note">Можно завершить и сейчас: эти задания будут ждать в строке «Результат не внесён» в графике.</p></div>`
   +`<div class="entity-dialog-foot"><button type="button" class="btn ghost" data-finish-cancel>Отмена</button><button type="button" class="btn amber" data-finish-ok>Завершить выезд</button></div>`;
}

// Ответ: {action:'finish'} — завершить; {action:'result',order} — сначала результат; null — отмена.
export function openTripFinishDialog({trip,tasks,question,esc,protect,document:doc=globalThis.document}){
  return new Promise(resolve=>{
    const dialog=doc.createElement('dialog');dialog.className='entity-panel-dialog trip-finish-dialog';dialog.setAttribute('aria-labelledby','tripFinishTitle');
    dialog.innerHTML=tripFinishDialogHTML({trip,tasks,question,esc});
    let answer=null;const done=value=>{answer=value;dialog.close();};
    dialog.querySelector('[data-finish-ok]').onclick=()=>done({action:'finish'});
    dialog.querySelector('[data-finish-cancel]').onclick=()=>done(null);
    dialog.querySelectorAll('[data-finish-result]').forEach(b=>b.onclick=()=>done({action:'result',order:tasks.find(o=>o.id===b.dataset.finishResult)}));
    dialog.addEventListener('close',()=>{dialog.remove();resolve(answer);});
    doc.body.append(dialog);protect?.(dialog);dialog.showModal();
    dialog.querySelector('[data-finish-result],[data-finish-ok]')?.focus();
  });
}
