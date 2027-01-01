import {Window} from 'happy-dom';
import {afterEach,describe,expect,it} from 'vitest';
import {createStatusList} from '../src/dispatcher/lists.js';
import {cardHTML,chipsHTML,linksHTML,rowHTML} from '../src/dispatcher/section.js';

const windows=[];
afterEach(async()=>{for(const w of windows.splice(0))await w.happyDOM.close();});

const STATUSES=[{key:'open',label:'Открыта'},{key:'work',label:'В работе'},{key:'done',label:'Закрыта',final:true,limit:2}];
const RECORDS=[{id:'a',status:'open'},{id:'b',status:'work'},{id:'c',status:'done'},{id:'d',status:'open'}];

function mount({single=false,stored=null}={}){
 const w=new Window({url:'https://example.test/'});windows.push(w);const d=w.document;
 if(stored)w.localStorage.setItem('dlight.dispatcher.test.columns',stored);
 d.body.innerHTML='<section class="dp"><div class="dp-view"><button data-dp-view="list">Список</button><button data-dp-view="kanban">Канбан</button></div><div class="dp-chips"></div><div class="dp-body"></div></section>';
 const section=d.querySelector('section');
 const list=createStatusList({section,key:'test',label:'Тест',statuses:STATUSES,forms:['запись','записи','записей'],single,
  columns:[{label:'Запись'},{label:'Статус',cls:'dp-c-state'}],status:r=>r.status,sortKey:r=>r.id,
  row:r=>({id:r.id,cells:[r.id,r.status]}),card:r=>cardHTML({id:r.id,no:'DLS-REQ-01/10/26-0'+r.id,title:r.id}),open:()=>{},none:{title:'Пусто'}});
 list.render({records:RECORDS,total:RECORDS.length});
 const click=sel=>section.querySelector(sel).dispatchEvent(new w.MouseEvent('click',{bubbles:true}));
 const pressed=()=>[...section.querySelectorAll('[data-dp-chip][aria-pressed=true]')].map(b=>b.dataset.dpChip);
 const columns=()=>[...section.querySelectorAll('.dp-col')].map(c=>c.dataset.kst);
 const rows=()=>[...section.querySelectorAll('tr[data-dp-row]')].map(r=>r.dataset.dpRow);
 return {w,section,list,click,pressed,columns,rows};
}

describe('dispatcher status list',()=>{
 it('picks several statuses: the list and the kanban show only them, «Все» clears the choice',()=>{
  const v=mount();
  expect(v.pressed()).toEqual(['all']);
  v.click('[data-dp-chip=open]');
  expect(v.pressed()).toEqual(['open']);expect(v.rows().sort()).toEqual(['a','d']);
  v.click('[data-dp-chip=done]');
  expect(v.pressed()).toEqual(['open','done']);expect(v.rows().sort()).toEqual(['a','c','d']);
  v.click('[data-dp-view=kanban]');
  expect(v.columns()).toEqual(['open','done']);
  v.click('[data-dp-chip=open]');
  expect(v.columns()).toEqual(['done']);
  v.click('[data-dp-chip=all]');
  expect(v.pressed()).toEqual(['all']);expect(v.columns()).toEqual(['open','work','done']);
 });
 it('turns a full choice back into «Все» and remembers the choice for the section',()=>{
  const v=mount();
  for(const key of ['open','work','done'])v.click(`[data-dp-chip=${key}]`);
  expect(v.pressed()).toEqual(['all']);
  v.click('[data-dp-chip=work]');v.click('[data-dp-chip=done]');
  expect(JSON.parse(v.w.localStorage.getItem('dlight.dispatcher.test.columns'))).toEqual(['work','done']);
  const again=mount({stored:'["done","gone"]'});
  expect(again.pressed()).toEqual(['done']);expect(again.rows()).toEqual(['c']);
 });
 it('keeps one status in a single-filter section and does not store it',()=>{
  const v=mount({single:true});
  v.click('[data-dp-chip=open]');v.click('[data-dp-chip=work]');
  expect(v.pressed()).toEqual(['work']);
  expect(v.w.localStorage.getItem('dlight.dispatcher.test.columns')).toBeNull();
  v.list.setChip('done');v.list.repaint();
  expect(v.pressed()).toEqual(['done']);
 });
 it('names every chosen status in the empty result',()=>{
  const v=mount();
  v.list.render({records:[{id:'a',status:'open'}],total:4});
  v.click('[data-dp-chip=work]');v.click('[data-dp-chip=done]');
  const empty=v.section.querySelector('.dp-empty').textContent;
  expect(empty).toContain('«В работе», «Закрыта»');
  expect(empty).toContain('Показать все 1');
 });
 it('shows the kanban on the phone too',()=>{
  const v=mount();
  v.w.matchMedia=()=>({matches:true,addEventListener(){},removeEventListener(){}});
  v.click('[data-dp-view=kanban]');
  expect(v.section.querySelector('.dp-board')).toBeTruthy();
  expect(v.section.classList.contains('is-board')).toBe(true);
 });
});

describe('dispatcher builders',()=>{
 it('marks every picked chip pressed and «Все» only when nothing is picked',()=>{
  const items=[{key:'all',label:'Все',count:3},{key:'a',label:'А',count:1},{key:'b',label:'Б',count:2}];
  const pressed=html=>[...html.matchAll(/data-dp-chip="(\w+)" aria-pressed="true"/g)].map(m=>m[1]);
  expect(pressed(chipsHTML(items,new Set()))).toEqual(['all']);
  expect(pressed(chipsHTML(items,new Set(['a','b'])))).toEqual(['a','b']);
  expect(pressed(chipsHTML(items,'b'))).toEqual(['b']);
 });
 it('puts the card number on its own line beside the menu, breakable at hyphens, and keeps it in the link name',()=>{
  const html=cardHTML({id:'1',no:'DLS-TRP-21/12/26-01',title:'Станция',open:'data-x="1"',menu:'<details class="dp-menu"></details>'});
  expect(html).toContain('<div class="dp-kc-top"><span class="dp-no" aria-hidden="true">DLS-<wbr>TRP-<wbr>21/12/26-<wbr>01</span><details class="dp-menu">');
  expect(html).toContain('<button type="button" class="dp-open" data-x="1"><span class="sr-only">DLS-TRP-21/12/26-01 </span>Станция</button>');
 });
 it('lists linked records under a summary with counts and leaves it out when there are none',()=>{
  const html=linksHTML({label:'Задания и выезды заявки DLS-REQ-01/10/26-01',groups:[
   {label:'Задания',items:[{no:'DLS-TSK-01/10/26-01',title:'Диагностика',meta:'В работе · 05–06.10.2026',attr:'data-job-task="t1"'}]},
   {label:'Выезды',items:[{no:'DLS-TRP-01/10/26-01',title:'',meta:'План',attr:'data-job-trip="r1"'},{no:'DLS-TRP-02/10/26-01',title:'',meta:'',attr:'data-job-trip="r2"'}]}]});
  expect(html).toContain('<span>Задания <b>1</b> · Выезды <b>2</b></span>');
  expect(html).toContain('aria-label="Задания и выезды заявки DLS-REQ-01/10/26-01: Задания 1, Выезды 2"');
  expect(html).toContain('data-job-task="t1"');expect(html.match(/data-job-trip=/g)).toHaveLength(2);
  expect(linksHTML({label:'x',groups:[{label:'Задания',items:[]}]})).toBe('');
 });
 it('renders the links as a full-width row under the record',()=>{
  const html=rowHTML({id:'j1',cells:['A','B'],links:'<details class="dp-links"></details>'},[{label:'A'},{label:'B'}]);
  expect(html).toContain('<tr class="dp-row has-links" data-dp-row="j1">');
  expect(html).toContain('<tr class="dp-row-links" data-dp-for="j1"><td colspan="4"><details class="dp-links"></details></td></tr>');
  expect(rowHTML({id:'j2',cells:['A','B']},[{label:'A'},{label:'B'}])).not.toContain('dp-row-links');
 });
});
