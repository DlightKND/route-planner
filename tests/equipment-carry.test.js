import {it,expect,vi,afterEach} from 'vitest';
import {Window} from 'happy-dom';
import {orderMachines,wireSettlement,settlementFields,confirmBalances} from '../src/fin/equipment.js';

let win;
afterEach(async()=>{await win?.happyDOM.close();vi.unstubAllGlobals();});
function setup(){
 win=new Window();
 vi.stubGlobal('document',win.document);
 const form=win.document.createElement('form');
 win.document.body.append(form);
 return form;
}
const balances=[{source:'one',equipment_id:'a',machine:'A',number:7,crew:2,hours:2.5,title:'Filter'},
 {source:'two',equipment_id:'b',machine:'B',number:8,crew:1,hours:1,title:'Pump'}];
const db={rpc:async()=>({data:{items:balances}})};
it('assigns a sole machine and isolates the preview when the selection changes',async()=>{
 const form=setup();
 const machines=[{id:'a',model:'A'},{id:'b',model:'B'}];
 orderMachines(form,db,{equipment_id:'a'},machines);
 await Promise.resolve();
 expect(form.querySelector('select').value).toBe('a');
 expect(form.textContent).toContain('Filter');
 expect(form.textContent).not.toContain('Pump');
 orderMachines(form,db,{equipment_ids:['a','b']},machines);
 await Promise.resolve();
 const field=form.querySelector('select');
 expect(field.value).toBe('');
 expect(form.textContent).not.toContain('Filter');
 field.value='b';field.dispatchEvent(new win.Event('change'));
 expect(form.textContent).toContain('Pump');
 expect(form.textContent).not.toContain('Filter');
});
it('requires a payer only for extra hours and a reason for client billing',()=>{
 const form=setup(),view={works:[{id:'w',title:'Pump',settlement:{plan:5,fact:2.5,remaining:2.5,price:500,income:250,rate:100,cost:50}}]};
 form.innerHTML=settlementFields(view);
 const read=wireSettlement(form,view),field=n=>form.querySelector('[name='+n+']');
 expect(read().w).toEqual({base:2.5,hours:2.5,payer:null,reason:null});
 field('hours').value='4';read();expect(field('payer').required).toBe(true);
 field('payer').value='client';read();expect(field('change').required).toBe(true);
 field('change').value='Согласовано';expect(read().w.reason).toBe('Согласовано');
 expect(form.querySelector('[data-next]').textContent).toContain('400');
 field('payer').value='own';expect(read().w.reason).toBeNull();
 expect(form.querySelector('[data-next]').textContent).toContain('250');
});
it('confirms only the balances displayed and rejects a blank reason',async()=>{
 setup();
 const answer=confirmBalances(db,'job');
 await Promise.resolve();
 const d=win.document.querySelector('dialog');
 expect(d.querySelectorAll('section')).toHaveLength(2);
 const submit=()=>d.querySelector('form').onsubmit(new win.Event('submit'));
 d.querySelector('input').value='  ';await submit();expect(d.open).toBe(true);
 d.querySelector('input').value='Клиент отказался';await submit();
 expect(await answer).toEqual({writeoff_reason:'Клиент отказался',writeoff_ids:['one','two']});
});
it('supports cancellation copy when writing off balances on cancelled status',async()=>{
 setup();
 const answer=confirmBalances(db,'job','cancelled');
 await Promise.resolve();
 const d=win.document.querySelector('dialog');
 expect(d.textContent).toContain('Отменить заявку и списать остатки?');
 expect(d.querySelector('[type=submit]').textContent).toBe('Отменить и списать');
 d.querySelector('input').value='Заказчик отменил заявку';
 await d.querySelector('form').onsubmit(new win.Event('submit'));
 expect(await answer).toEqual({writeoff_reason:'Заказчик отменил заявку',writeoff_ids:['one','two']});
});
it('clamps remaining carry-over revenue to zero when manual fact income exceeds plan price',()=>{
 const form=setup(),view={works:[{id:'w',title:'Over',settlement:{plan:4,fact:2,remaining:2,price:4000,income:6500,rate:1000,cost:800}}]};
 form.innerHTML=settlementFields(view);
 wireSettlement(form,view);
 expect(form.querySelector('[data-next]').textContent).toContain('0');
 expect(form.querySelector('[data-next]').textContent).not.toContain('-');
});
