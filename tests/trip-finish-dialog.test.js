import {it,expect} from 'vitest';
import {Window} from 'happy-dom';
import {tripFinishTasks,tripFinishDialogHTML,openTripFinishDialog} from '../src/app/trip-finish-dialog.js';

// П. 2 плана графика: при завершении выезда — его задания без результата, начатые первыми.
const esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'})[c]);
const links=[
 {order_id:'c',service_orders:{id:'c',number:103,title:'Отчёт',status:'review'}},
 {order_id:'b',service_orders:{id:'b',number:102,title:'Поверка',status:'assigned'}},
 {order_id:'a',service_orders:{id:'a',number:104,title:'Насос <B>',status:'in_progress',job_id:'j'}},
 {order_id:'d',service_orders:{id:'d',number:101,title:'Отменено',status:'cancelled'}}];

it('keeps only tasks without a result and puts the started ones first',()=>{
 expect(tripFinishTasks(links).map(o=>o.number)).toEqual([104,102]);
 expect(tripFinishTasks([])).toEqual([]);expect(tripFinishTasks(null)).toEqual([]);
});

it('offers the result only where it can be entered now and names the trip',()=>{
 const html=tripFinishDialogHTML({trip:{number:58},tasks:tripFinishTasks(links),question:'Трек перестанет писаться.',esc});
 const doc=new Window().document;doc.body.innerHTML=html;
 expect(doc.querySelector('h3').textContent).toBe('Завершить выезд №58?');
 expect(doc.querySelector('.trip-finish-head').textContent).toBe('Без результата — 2 задания');
 expect([...doc.querySelectorAll('[data-finish-result]')].map(b=>b.dataset.finishResult)).toEqual(['a']);
 expect(doc.querySelector('.trip-finish-task b').textContent).toBe('№104 · Насос <B>');
 expect(tripFinishDialogHTML({trip:null,tasks:tripFinishTasks(links).slice(0,1),question:'',esc})).toContain('Завершить выезд?</h3>');
});

it('answers finish, result with its task, or nothing on cancel',async()=>{
 const doc=new Window().document,tasks=tripFinishTasks(links);
 const pick=async selector=>{const answer=openTripFinishDialog({trip:{number:58},tasks,question:'',esc,document:doc});doc.querySelector(selector).click();return answer;};
 expect(await pick('[data-finish-ok]')).toEqual({action:'finish'});
 expect(await pick('[data-finish-result]')).toEqual({action:'result',order:tasks[0]});
 expect(await pick('[data-finish-cancel]')).toBeNull();
 expect(doc.querySelectorAll('dialog')).toHaveLength(0);
});
