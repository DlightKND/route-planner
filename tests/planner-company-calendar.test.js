import {it,expect} from 'vitest';
import {dayWindow} from '../src/core/schedule.js';
import {plannerCapacity,plannerChangeIssue,movePlannerPart} from '../src/core/planner-workspace.js';
import {plannerAbsenceDay,plannerAbsenceSummary,plannerAbsences} from '../src/core/planner-absence.js';
import {plannerGroupConflicts} from '../src/core/planner-conflicts.js';
import {moveAtTime,requestedOvertime,uncovered,overtimeByDay} from '../src/core/planner-overtime.js';
import {plannerFactOvertime} from '../src/core/planner-statistics.js';
import {presenceDaily} from '../src/core/trip-review.js';

const date='2026-10-05',sat='2026-10-10',admin={role:'admin',id:'boss'};
const vacation={absence:'vacation',absence_prev:{start_h:8,end_h:17,tol_h:1,row:true},start_h:0,end_h:0,tol_h:0};
const settings=(row=vacation)=>({dayStart:7,dayEnd:16,staffDay:{['a|'+date]:row},calendar:{},overtime:[]});
const work=(start=10,end=12)=>({source_key:'work:1',kind:'work',order_id:'1',people:['a','b'],manual:true,parts:[{date,start,end,id:'1',offset:0}]});
const data=(g,s)=>({groups:[g],orders:[{id:'1',date_from:date,date_to:date,status:'assigned'}],trips:[],requests:[],profiles:[],today:date,settings:s});

it('overrides the weekly calendar for everybody and restores individual shifts, without promoting old closures',()=>{
 const s=settings({start_h:8,end_h:17,tol_h:0});
 s.staffDay['b|'+date]={start_h:0,end_h:0};
 expect(plannerCapacity(['a','b'],date,date,s).hours).toBe(9);
 s.calendar[date]=false;
 expect(plannerCapacity(['a','b'],date,date,s).hours).toBe(0);
 delete s.calendar[date];
 expect(dayWindow('a',date,s)).toMatchObject({start:8,end:17});
 expect(dayWindow('b',date,s)).toBeNull();
 s.calendar[sat]=true;
 expect(plannerCapacity(['a','b'],sat,sat,s).hours).toBe(18);
});

it('never loses a vacation when the date closes and deducts its fund only once',()=>{
 const s=settings();
 s.calendar[date]=false;
 expect(plannerAbsenceDay('a',date,s)).toMatchObject({reason:'vacation',working:false,lost:0});
 expect(plannerAbsences(s,['a'],date,date)[0].working).toBe(0);
 expect(overtimeByDay('a',date,[{start:10,end:12}],s)).toEqual({total:2,totals:{vacation:2}});
 s.calendar[date]=true;
 expect(plannerAbsenceDay('a',date,s)).toMatchObject({lost:9});
 expect(dayWindow('a',date,s)).toBeNull();
});

it('consents apply only to the assigned person, interval and source, and preserve real collisions',()=>{
 const s=settings(),g=work(),d=data(g,s),part=g.parts[0];
 s.overtime.push({source_key:g.source_key,person:'a',date,start:10,end:11});
 expect(plannerGroupConflicts(g,d)).toMatchObject([{type:'absence',slot:{start:11,end:12}}]);
 s.overtime[0].end=12;
 expect(plannerGroupConflicts(g,d)).toEqual([]);
 expect(plannerAbsenceSummary({person:'a',from:date,to:date},d).overlaps).toEqual([]);
 const road={...g,source_key:'road:2',kind:'road',order_id:null,people:['a']};
 expect(uncovered(road,part,'a',s)).toHaveLength(1);
 d.groups.push(road);
 expect(plannerGroupConflicts(g,d).map(c=>c.type)).toEqual(['busy']);
 expect(plannerChangeIssue([g],d,admin)).toContain('уже есть работа');
 expect(dayWindow('a',date,s)).toBeNull();
});

it('manual drop can cross partial leave, only the part after the cutoff is approved',()=>{
 const s=settings({...vacation,start_h:8,end_h:12});
 const g=work(8,10),d=data(g,s);
 const moved=moveAtTime(g,g.parts[0],date,11,s,true);
 expect(moved.parts[0]).toMatchObject({date,start:11,end:13});
 expect(requestedOvertime([moved],d)).toEqual([{person:'a',source_key:g.source_key,date,start:12,end:13}]);
 expect(plannerCapacity(['a'],date,date,s).hours).toBe(4);
 expect(movePlannerPart(g,'1',date,14,s).parts[0].date).toBe('2026-10-06');
});

it('weekend overtime is explicit, never creates free hours and never follows a moved assignment',()=>{
 const s=settings({}),g=work(),d=data(g,s);
 const moved=moveAtTime(g,g.parts[0],sat,10,s,true);
 s.overtime=requestedOvertime([moved],d);
 expect(s.overtime.map(o=>o.person)).toEqual(['a','b']);
 const current=data(moved,s);
 current.orders[0].date_from=sat;current.orders[0].date_to=sat;
 expect(plannerGroupConflicts(moved,current)).toEqual([]);
 expect(plannerCapacity(['a','b'],sat,sat,s).hours).toBe(0);
 expect(movePlannerPart(g,'1',sat,10,s).parts[0].date).toBe('2026-10-12');
 expect(uncovered(moved,{date:sat,start:11,end:13},'a',s)).toMatchObject([{start:12,end:13}]);
 expect(overtimeByDay('b',sat,moved.parts,s).totals).toEqual({weekend:2});
});

it('counts actual outside hours even below the daily fund, splitting by Kyiv midnight and merging overlaps',()=>{
 const s=settings({...vacation,start_h:8,end_h:12});
 const stay={trip_id:'t',job_id:'j',status:'approved',crew_source:'manager',crew_ids:['a'],stay_from:date+'T11:00Z',stay_to:date+'T12:30Z',minutes_mgr:90};
 const actual=presenceDaily([stay],date,date),d=data(work(),s);
 expect(actual[0]).toMatchObject({start:14,end:15.5,hours:1.5});
 const parts={},daily=new Map();
 expect(plannerFactOvertime(d,['a'],actual,[],null,daily,parts).total).toBe(1.5);
 expect(parts).toEqual({vacation:1.5});
 expect(daily.get(date)).toBe(1.5);
 expect(plannerFactOvertime(d,['a'],actual,[{engineer:'a',date,start:15,end:16,hours:1}]).total).toBe(2);
 expect(overtimeByDay('a',date,[{start:11,end:13},{start:12,end:14}],s).total).toBe(2);
 expect(overtimeByDay('b',date,[{start:16,end:18}],s).total).toBe(2);
 expect(presenceDaily([{...stay,stay_from:date+'T20:00Z',stay_to:date+'T22:00Z',minutes_mgr:120}],date,'2026-10-06').map(x=>[x.start,x.end,x.hours])).toEqual([[23,24,1],[0,1,1]]);
});
