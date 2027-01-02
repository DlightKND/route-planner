import {it,expect} from 'vitest';
import {dayWindow} from '../src/core/schedule.js';
import {plannerCapacity,plannerChangeIssue,movePlannerPart} from '../src/core/planner-workspace.js';
import {plannerAbsenceDay,plannerAbsenceSummary,plannerAbsences} from '../src/core/planner-absence.js';
import {plannerGroupConflicts} from '../src/core/planner-conflicts.js';
import {effectiveApproved,approvedHoursForDay,moveAtTime,requestedOvertime,uncovered,overtimeByDay} from '../src/core/planner-overtime.js';
import {plannerFactOvertime} from '../src/core/planner-statistics.js';
import {presenceDaily} from '../src/core/trip-review.js';
import {plannerTimelineHTML} from '../src/planner-view.js';
import {Window} from 'happy-dom';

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

it('clears stale overtime indicators when a closed day opens and merges overlapping approved hours',()=>{
 const s=settings({});
 const g1={source_key:'work:1',kind:'work',order_id:'1',people:['a'],manual:true,parts:[{date:sat,start:10,end:12,id:'p1',offset:0}]};
 const g2={source_key:'road:2',kind:'road',trip_id:'t1',people:['a'],manual:true,parts:[{date:sat,start:11,end:13,id:'p2',offset:0}]};
 s.overtime=[
  {id:'o1',source_key:'work:1',person:'a',date:sat,start:10,end:12},
  {id:'o2',source_key:'road:2',person:'a',date:sat,start:11,end:13},
 ];
 const d={groups:[g1,g2],orders:[{id:'1',number:101,title:'Насос',status:'in_progress',date_from:sat,date_to:sat}],trips:[{id:'t1',number:5}],requests:[],profiles:[{id:'a',full_name:'Анна Смирнова'}],today:sat,settings:s};
 expect(effectiveApproved(g1,g1.parts[0],'a',s)).toEqual([{start:10,end:12}]);
 expect(approvedHoursForDay('a',sat,d)).toBe(3);

 // Card keeps real task status alongside the dedicated overtime badge, and week view surfaces weekend load.
 const win=new Window();
 const row={...g1.parts[0],source_key:g1.source_key,kind:'work',order_id:'1',order:d.orders[0],person:'a',group:g1};
 win.document.body.innerHTML=plannerTimelineHTML(d,{from:sat,to:sat,people:['a'],viewDays:1,zoom:30,calendarHeight:700},admin,[row],[]);
 expect(win.document.querySelector('.event-state-label').textContent).toBe('В работе');
 expect(win.document.querySelector('.pw-overtime-badge').textContent).toBe('Сверхурочно');
 win.document.body.innerHTML=plannerTimelineHTML(d,{from:sat,to:sat,people:['a'],viewDays:7,calendarHeight:700},admin,[row],[]);
 expect(win.document.querySelector('.pw-week-load[data-person=a]').textContent.trim()).toBe('АС 3:00 ч');
 expect(win.document.querySelector('.pw-week-load[data-person=a]').dataset.load).toBe('over');

 // Opening Saturday turns 10:00–12:00 into regular shift hours: no ghost overtime badge or hours.
 s.calendar[sat]=true;
 expect(effectiveApproved(g1,g1.parts[0],'a',s)).toEqual([]);
 expect(approvedHoursForDay('a',sat,d)).toBe(0);
});

it('keeps untimed excess on partial leave out of vacation and avoids merging partial leave into a full day',()=>{
 const partial=settings({...vacation,start_h:8,end_h:12});
 // 6h untimed manual work vs 4h fund on a partial-leave day -> 2h regular excess, not vacation.
 expect(overtimeByDay('a',date,[{hours:6}],partial)).toEqual({total:2,totals:{regular:2}});
 // Full-day absence still attributes untimed work to vacation.
 expect(overtimeByDay('a',date,[{hours:2}],settings())).toEqual({total:2,totals:{vacation:2}});

 // Full vacation on Mon followed by partial vacation on Tue must stay two separate absence spans.
 const s=settings();
 s.staffDay['a|2026-10-06']={...vacation,start_h:8,end_h:12};
 const spans=plannerAbsences(s,['a'],date,'2026-10-06');
 expect(spans).toHaveLength(2);
 expect(spans[0].partial).toBeNull();
 expect(spans[1].partial).toBe(12);
});
