import {it,expect} from 'vitest';
import {transferPlannerPart,resetPlannerPartPeople,plannerPartPeople,plannerAssignments,movePlannerPart,joinPlannerParts,plannerPartChain,plannerChangeIssue,groupHours} from '../src/core/planner-workspace.js';
import {plannerGroupConflicts} from '../src/core/planner-conflicts.js';
import {plannerBusyRows} from '../src/core/planner-events.js';

// Этап 3б: часть задания передаётся другому участнику команды; кто делает участок — его список people, иначе вся команда.
const mon='2026-10-26',tue='2026-10-27',wed='2026-10-28',settings={dayStart:7,dayEnd:16,toleranceH:1,weekend:[0,6],staffDay:{}};
const bar=(people=['a','b'])=>({source_key:'work:o',kind:'work',order_id:'o',people,manual:false,parts:[
 {id:'p1',date:mon,start:9,end:16,offset:0},{id:'p2',date:tue,start:9,end:16,offset:7},{id:'p3',date:wed,start:9,end:12,offset:14}]});
const data=groups=>({groups,orders:[{id:'o',number:7,status:'planned'},{id:'x',number:8,status:'planned'}],trips:[],links:[],requests:[],profiles:[],settings});
const actor={id:'admin',role:'admin',active:true};

it('gives one day of a two-person bar to the other person and keeps the rest with the whole crew',()=>{
 const g=bar(),original=structuredClone(g),moved=transferPlannerPart(g,'p2','a','b');
 expect(g).toEqual(original);expect(moved.manual).toBe(true);expect(groupHours(moved)).toBe(groupHours(g));
 expect(moved.parts.map(p=>[p.id,plannerPartPeople(moved,p)])).toEqual([['p1',['a','b']],['p2',['b']],['p3',['a','b']]]);
 expect(moved.parts.find(p=>p.id==='p2').people).toEqual(['b']);expect('people' in moved.parts.find(p=>p.id==='p1')).toBe(false);
 // Участок отделён от соседних: перенос по рабочим часам идёт одним составом.
 expect(plannerPartChain(moved,'p1').map(p=>p.id)).toEqual(['p1']);expect(plannerPartChain(moved,'p2').map(p=>p.id)).toEqual(['p2']);expect(plannerPartChain(moved,'p3').map(p=>p.id)).toEqual(['p3']);
 const rows=plannerAssignments(data([moved])).filter(r=>r.date===tue).map(r=>r.person);expect(rows).toEqual(['b']);
});

it('swaps a person inside a three-person crew in crew order; returning to the whole crew drops the list',()=>{
 const g=bar(['a','b','c']);let moved=transferPlannerPart(g,'p1','b','c');
 expect(moved.parts[0].people).toEqual(['a','c']);
 moved=transferPlannerPart(moved,'p1','c','b');expect(moved.parts[0].people).toEqual(['a','b']);
 moved=resetPlannerPartPeople(moved,'p1');expect('people' in moved.parts[0]).toBe(false);expect(plannerPartPeople(moved,moved.parts[0])).toEqual(['a','b','c']);
 // Участник, которого уже нет в команде, не учитывается; пустой остаток — снова вся команда.
 expect(plannerPartPeople({people:['a','b']},{people:['c','b']})).toEqual(['b']);expect(plannerPartPeople({people:['a','b']},{people:['c']})).toEqual(['a','b']);
 moved=transferPlannerPart(transferPlannerPart(g,'p3','a','b'),'p3','c','b');expect(moved.parts[2].people).toEqual(['b']);
 expect(resetPlannerPartPeople(moved,'p3').parts[2].people).toBeUndefined();
});

it('splits a manual carry chain around the transferred day like a cut',()=>{
 let g={...bar(),manual:true,parts:bar().parts.map(p=>({...p,carry_root:'p1'}))};g=transferPlannerPart(g,'p2','a','b');
 expect(g.parts.map(p=>p.carry_root)).toEqual(['p1','p2','p3']);
 g={...bar(),manual:true,parts:bar().parts.map(p=>({...p,carry_root:'p1'}))};g=transferPlannerPart(g,'p1','a','b');
 expect(g.parts.map(p=>p.carry_root)).toEqual(['p1','p2','p2']);
});

it('refuses roads, outsiders and a person who does not do that part',()=>{
 expect(()=>transferPlannerPart({...bar(),source_key:'road:t',kind:'road',trip_id:'t'},'p1','a','b')).toThrow('Дорогу выезда едут все его участники.');
 expect(()=>transferPlannerPart(bar(),'p1','a','z')).toThrow('только участнику команды');
 const once=transferPlannerPart(bar(),'p2','a','b');expect(()=>transferPlannerPart(once,'p2','a','b')).toThrow('передавать нечего');
});

it('moves a transferred day by the hours of those who do it and keeps their list on carried pieces',()=>{
 // У «b» вторник короче: 9–13 без допуска; часть, которую делает только он, переносится по его часам.
 const s={...settings,staffDay:{['b|'+tue]:{start_h:9,end_h:13,tol_h:0}}};
 const moved=movePlannerPart(transferPlannerPart(bar(),'p2','a','b'),'p2',tue,9,s),tail=moved.parts.filter(p=>p.people?.[0]==='b');
 expect(tail.map(({date,start,end})=>({date,start,end}))).toEqual([{date:tue,start:9,end:13},{date:wed,start:7,end:10}]);
 // Продолжение во вторник ушло на среду поверх участка всей команды — порядок частей нарушен, перенос не пройдёт.
 expect(plannerChangeIssue([moved],data([bar()]),actor)).toBe('Продолжение должно идти после предыдущей части.');
});

it('joins only parts done by the same people',()=>{
 const g=transferPlannerPart({...bar(),manual:true},'p2','a','b');
 expect(()=>joinPlannerParts(g,'p1','p2',settings)).toThrow('Эти части делают разные люди');
});

it('counts collisions, conflicts and busy rows by the people of each part',()=>{
 const freed=transferPlannerPart(bar(),'p2','a','b'),other={source_key:'work:x',kind:'work',order_id:'x',people:['a'],manual:true,parts:[{id:'x1',date:tue,start:10,end:12,offset:0}]};
 // «a» свободен во вторник — может взять другую работу в это время.
 expect(plannerChangeIssue([other],data([freed,other]),actor)).toBe('');
 expect(plannerGroupConflicts(freed,data([freed,other])).filter(c=>c.type==='overlap')).toEqual([]);
 expect(plannerBusyRows(data([freed]),['a','b'],tue,9,16).map(r=>r.person)).toEqual(['b']);
 // Отдать вторник обратно «a», который уже занят другой работой, нельзя.
 expect(plannerChangeIssue([transferPlannerPart(freed,'p2','b','a')],data([freed,other]),actor)).toMatch(/уже есть работа/);
});
