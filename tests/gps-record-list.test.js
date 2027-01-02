import {describe,it,expect} from 'vitest';
import {Window} from 'happy-dom';
import {listHTML} from '../src/gps-record/view.js';

// «Разбор по дням» списком: пилюли «Стоянки» и «Дорога» включаются независимо;
// обе включены — одна таблица по времени.
const t=h=>Date.parse(`2026-10-05T${h}:00Z`);
const rows={
 stays:[
  {id:'s1',n:1,from:t('06:00'),to:t('07:00'),title:'Объект А',state:'open',gps:60,recovered:0,split:[],minutes:60,manual:false},
  {id:'s2',n:2,from:t('09:00'),to:t('10:00'),title:'Объект Б',state:'accepted',gps:40,recovered:20,split:[],minutes:60,manual:false}],
 roads:[
  {id:'r1',from:t('05:00'),to:t('06:00'),title:'База → Объект А',kind:'gps',label:'По GPS',km:40,direct:30,speed:40,editable:false,pending:false,risk:false,status:'GPS'},
  {id:'r2',from:t('07:00'),to:t('09:00'),title:'Объект А → Объект Б',kind:'rest',label:'Достроено',km:12.5,direct:10,speed:6,editable:true,pending:true,risk:false,status:'Проверить'}]
};
const mount=html=>{const w=new Window();w.document.body.innerHTML=html;return w.document;};
const order=d=>[...d.querySelectorAll('tbody tr')].map(tr=>tr.dataset.grRowStay||tr.dataset.grRowRoad);

describe('GPS record list',()=>{
 it('shows stays and roads together by time when both pills are on',()=>{
  const d=mount(listHTML({rows,show:new Set(['stays','road'])}));
  expect(d.querySelector('.gr-list.is-all')).not.toBeNull();
  expect(order(d)).toEqual(['r1','s1','r2','s2']);
  expect([...d.querySelectorAll('[data-gr-show]')].map(b=>[b.dataset.grShow,b.getAttribute('aria-pressed')])).toEqual([['stays','true'],['road','true']]);
  expect(d.querySelector('tfoot').textContent).toContain('2 стоянки · 2 участка дороги');
 });
 it('filters the joint list: needs attention and recovered',()=>{
  expect(order(mount(listHTML({rows,show:new Set(['stays','road']),filter:'attention'})))).toEqual(['s1','r2']);
  expect(order(mount(listHTML({rows,show:new Set(['stays','road']),filter:'rest'})))).toEqual(['r2','s2']);
 });
 it('keeps the single-kind tables and asks to choose when both pills are off',()=>{
  expect(mount(listHTML({rows,show:new Set(['stays'])})).querySelector('.gr-list.is-stays')).not.toBeNull();
  expect(mount(listHTML({rows,show:new Set(['road'])})).querySelector('.gr-list.is-roads')).not.toBeNull();
  const none=mount(listHTML({rows,show:new Set()}));
  expect(none.querySelector('table')).toBeNull();
  expect(none.querySelector('.gr-empty').textContent).toContain('Выберите, что показать');
  expect(none.querySelectorAll('[data-gr-show][aria-pressed="false"]')).toHaveLength(2);
 });
});
