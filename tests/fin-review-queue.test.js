import {describe,it,expect} from 'vitest';
import {reviewRow,reviewItemNotes,reviewNextStep} from '../src/fin/review-queue.js';
import {rowHTML} from '../src/dispatcher/section.js';

const COLUMNS=[{label:'Запись'},{label:'Что сделать',cls:'dp-c-state'},{label:'Было → стало'}];
const html=item=>rowHTML(reviewRow(item,'грн'),COLUMNS);

const items=[
 {flag_id:'f3',kind:'job',entity_id:'j1',number:4,title:'',reason:'Выполнена по старым правилам — итоги пересчитаются после закрытия заданий',rereview:true,legacy:{revenue:9583,cost:5989.38},new:{revenue:0,cost:0},diff:{revenue:-9583,cost:-5989.38},extra:{tasks_total:2,tasks_closed:0}},
 {flag_id:'f2',kind:'task',entity_id:'o1',number:60,title:'ТО',reason:'Материал перенесён без привязки к работе',rereview:false,legacy:null,new:{revenue:10,cost:5},diff:null,extra:{data_check:true}},
 {flag_id:'f1',kind:'trip',entity_id:'t1',number:11,title:'',reason:'Подтверждён по старым правилам — примите выезд заново',rereview:true,legacy:{revenue:9500,cost:3953.88},new:{revenue:11175.81,cost:7242.3},diff:{revenue:1675.81,cost:3288.42},extra:{stays_undecided:2,issues:0}}
];

describe('review queue',()=>{
 it('walks trips first, then tasks, then requests',()=>{
  expect(reviewNextStep(items).flag_id).toBe('f1');
  expect(reviewNextStep(items.filter(i=>i.kind!=='trip')).flag_id).toBe('f3');
 });
 it('explains what blocks each item',()=>{
  expect(reviewItemNotes(items[2])).toEqual(['Не решено стоянок: 2']);
  expect(reviewItemNotes(items[0])).toEqual(['Закрыто заданий: 0 из 2']);
 });
 it('renders a row with what to do, old to new difference and the row action',()=>{
  const trip=html(items[2]);
  expect(trip).toContain('Выезд №11');
  expect(trip).toContain('data-review-accept="t1"');
  expect(trip).toContain('Не решено стоянок: 2');
  expect(trip).toMatch(/Выручка [+−-]/);
  expect(html(items[0])).toContain('Закрыто заданий: 0 из 2');
 });
 it('offers manual resolve only for data checks and requests with all tasks closed',()=>{
  expect(html(items[1])).toContain('data-review-resolve="f2"');
  expect(html(items[2])).not.toContain('data-review-resolve="f1"');
  expect(html(items[0])).not.toContain('data-review-resolve="f3"');
 });

});
