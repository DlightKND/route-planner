import {it,expect} from 'vitest';
import {plannerPlanHint,plannerStaysNear} from '../src/core/planner-hints.js';

const day='2026-10-05';
const row=(status,extra={})=>({kind:'work',order_id:'o',trip_id:'t',person:'a',date:day,start:9,end:15,order:{id:'o',status},group:{parts:[{id:'p',date:day,start:9,end:15}]},...extra});
const stay=(start,end,extra={})=>({kind:'stop',date:day,start,end,people:['a'],order_id:'o',trip_id:'t',...extra});

it('names the GPS arrival when the crew is on site but the task is not started',()=>{
 expect(plannerPlanHint(row('assigned'),[stay(11,12),stay(10.5,11)])).toEqual({kind:'not-started',tone:'warning',text:'На объекте с 10:30 по GPS · работа не начата'});
 expect(plannerPlanHint(row('in_progress'),[stay(10.5,12)])).toBeNull();
 expect(plannerPlanHint(row('assigned'),[])).toBeNull();
});

it('matches stays of this person and task near the planned part only',()=>{
 const facts=[stay(10,11,{people:['b']}),stay(10,11,{order_id:'other'}),stay(17,18),stay(10,11,{kind:'road'}),stay(10,11,{date:'2026-10-06'}),stay(12,13,{order_id:null})];
 expect(plannerStaysNear(row('assigned'),facts)).toEqual([facts[5]]);
 expect(plannerPlanHint(row('assigned'),facts).text).toBe('На объекте с 12:00 по GPS · работа не начата');
 expect(plannerPlanHint(row('assigned',{kind:'road'}),facts)).toBeNull();
});

it('reports an overrun on the last part only, by the local clock of the same day',()=>{
 const now={date:day,hour:15.75};
 expect(plannerPlanHint(row('in_progress'),[],now)).toEqual({kind:'overrun',tone:'danger',text:'Идёт дольше плана на 45 мин'});
 expect(plannerPlanHint(row('in_progress'),[],{date:day,hour:15.1})).toBeNull();
 expect(plannerPlanHint(row('in_progress'),[],{date:'2026-10-06',hour:16})).toBeNull();
 const split=row('in_progress',{group:{parts:[{id:'p',date:day,start:9,end:15},{id:'q',date:'2026-10-06',start:9,end:11}]}});
 expect(plannerPlanHint(split,[],now)).toBeNull();
 expect(plannerPlanHint(row('in_progress'),[],{date:day,hour:17.5}).text).toBe('Идёт дольше плана на 2 ч 30 мин');
});
