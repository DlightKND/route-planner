import {it,expect} from 'vitest';
import {entityHeadHTML,entityFactsHTML,entityIntervalsHTML,plannerBarSummary,plannerRoadLeg,plannerDayLabel} from '../src/planner-entity-view.js';

// Правая панель бруска (26.12): шапка о выбранном бруске, сведения строками, отмеченный интервал.
const data={profiles:[{id:'a',full_name:'Анна Смирнова'},{id:'b',full_name:'Иван Коваленко'}]};
const group={source_key:'work:o1:t1',kind:'work',trip_id:'t1',people:['a','b'],manual:false,stale:false,parts:[{id:'p1',date:'2026-10-05',start:9,end:15,offset:0},{id:'p2',date:'2026-10-06',start:9,end:12,offset:6,people:['b']}]};

it('names the selected bar: day, time, duration, who does this part and how it was placed',()=>{
 expect(plannerDayLabel('2026-10-05')).toBe('Пн 05.10');
 const first=plannerBarSummary(group,group.parts[0],data,{hint:{text:'На объекте с 10:30 по GPS · работа не начата',tone:'warning'}});
 expect(first.when).toBe('Пн 05.10 · 09:00–15:00 · 6 ч');
 expect(first.who).toBe('Анна Смирнова, Иван Коваленко');
 expect(first.badges.filter(Boolean).map(b=>b.text)).toEqual(['Часть 1 из 2','По рабочему времени','На объекте с 10:30 по GPS · работа не начата']);
 const second=plannerBarSummary({...group,manual:true},group.parts[1],data);
 expect(second.who).toBe('Эту часть делает 1 из 2: Иван Коваленко');
 expect(second.badges.filter(Boolean).map(b=>b.text)).toEqual(['Часть 2 из 2','Размещено вручную']);
 expect(plannerBarSummary({...group,stale:true},group.parts[0],data).badges[1]).toEqual({text:'План требует проверки',tone:'warning'});
});

it('names a road leg by the trip stops and its planned kilometres',()=>{
 const trip={route_stops:[{type:'start',name:'Депо',lat:49.98,lng:36.2},{type:'job',name:'Водоканал',lat:49.99,lng:36.23}],route_plan:{legs:[{a:'49.98,36.2',b:'49.99,36.23',h:1.5,km:41.7}]}};
 expect(plannerRoadLeg({route_key:'49.98,36.2>49.99,36.23'},trip)).toEqual({title:'Депо → Водоканал',km:42});
 expect(plannerRoadLeg({route_key:'49.99,36.23>49.98,36.2'},trip)).toEqual({title:'Водоканал → Депо',km:null});
 expect(plannerRoadLeg({},trip)).toBeNull();
});

it('renders the head, facts with link rows and marks the selected interval',()=>{
 const head=entityHeadHTML({icon:'tasks',kicker:'Задание №101',status:'<span class="entity-status">Назначено</span>',title:'Диагностика <насоса>',when:'Пн 05.10 · 09:00–15:00 · 6 ч',badges:[false,{text:'Вручную'}]});
 expect(head).toContain('<h2 class="pw-entity-title">Диагностика &lt;насоса&gt;</h2>');
 expect(head).toContain('Задание №101</span><span class="entity-status">Назначено</span>');
 expect(head.match(/class="pw-entity-badge"/g)).toHaveLength(1);
 const facts=entityFactsHTML([{label:'SLA заявки',value:'09.10'},false,{label:'Заявка',value:'№7',target:{pw:'entity',kind:'request',id:'r1'}}]);
 expect(facts.match(/<div class="pw-entity-fact">/g)).toHaveLength(2);
 expect(facts).toContain('data-pw="entity" data-kind="request" data-id="r1"');
 expect(entityFactsHTML([false])).toBe('');
 const list=entityIntervalsHTML([group],data,{source_key:group.source_key,part_id:'p2'});
 expect(list.match(/aria-current="true"/g)).toHaveLength(1);
 expect(list).toContain('Вт 06.10 · 09:00–12:00</strong><small>В выезде · Иван · выбрано');
 expect(entityIntervalsHTML([],data,null)).toContain('Задание ещё не размещено.');
});
