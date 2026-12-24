import {it,expect,afterEach} from 'vitest';
import {Window} from 'happy-dom';
import {normalizePlannerData,plannerAssignments} from '../src/core/planner-workspace.js';
import {plannerWeeks,plannerTimelineHTML} from '../src/planner-view.js';

let win;
afterEach(async()=>{await win?.happyDOM.close();});
it('anchors calendar weeks on Monday and clips only their visible contents',()=>{
 expect(plannerWeeks('2026-10-29','2026-11-02')).toEqual([
  {from:'2026-10-26',to:'2026-11-01',visibleFrom:'2026-10-29',visibleTo:'2026-11-01'},
  {from:'2026-11-02',to:'2026-11-08',visibleFrom:'2026-11-02',visibleTo:'2026-11-02'}
 ]);
 expect(plannerWeeks('2026-12-31','2027-01-04').map(w=>[w.from,w.to])).toEqual([['2026-12-28','2027-01-03'],['2027-01-04','2027-01-10']]);
 expect(plannerWeeks('2026-10-26','2026-11-01')).toHaveLength(1);
});
it('labels partial weeks and bar dates without including out-of-period work or day actions',()=>{
 const dates=['2026-10-28','2026-10-29','2026-11-02','2026-11-03'];
 const data=normalizePlannerData({trips:[{id:'t'}],profiles:[{id:'a',full_name:'Анна'}],settings:{dayStart:7,dayEnd:16,toleranceH:1,weekend:[0,6]},groups:dates.map((date,i)=>({source_key:'road:'+i,trip_id:'t',kind:'road',people:['a'],parts:[{id:'p'+i,date,start:9,end:10,offset:0}]}))});
 // Список недели остаётся на телефоне; на планшете и компьютере неделя идёт шкалой (тест ниже).
 win=new Window();win.document.body.innerHTML=plannerTimelineHTML(data,{from:dates[1],to:dates[2],people:['a'],viewDays:7,mobile:true}, {id:'m',role:'admin'},plannerAssignments(data),[]);
 const sections=[...win.document.querySelectorAll('.week-block')];
 expect(sections.map(s=>s.querySelector('.calendar-date-pill').textContent)).toEqual(['Неделя · 26.10–01.11 · Показано 29.10–01.11','Неделя · 02.11–08.11 · Показано 02.11–02.11']);
 expect([...win.document.querySelectorAll('.pw-plan')].map(b=>b.dataset.part)).toEqual(['p1','p2']);
 expect(sections[0].querySelector('.pw-plan').textContent).toContain('09:00–10:00');expect(sections[0].querySelector('.pw-week-day-label').textContent).toBe('чт29.10');
 expect(sections[1].querySelector('.pw-plan').textContent).toContain('09:00–10:00');expect(sections[1].querySelector('.pw-week-day-label').textContent).toBe('пн02.11');expect(win.document.querySelector('.pw-time-head').textContent).toBe('День');
 expect([...win.document.querySelectorAll('[data-pw=workday-edit]')].map(b=>b.dataset.date)).toEqual(['2026-10-29','2026-10-30','2026-10-31','2026-11-01','2026-11-02']);
});
it('draws the desktop week as day columns on one hour scale with a lane and a load per person',()=>{
 const dates=['2026-10-28','2026-10-29','2026-11-02','2026-11-03'];
 const data=normalizePlannerData({trips:[{id:'t'}],profiles:[{id:'a',full_name:'Анна'},{id:'b',full_name:'Борис'}],settings:{dayStart:7,dayEnd:16,toleranceH:1,weekend:[0,6]},groups:dates.map((date,i)=>({source_key:'road:'+i,trip_id:'t',kind:'road',people:['a'],parts:[{id:'p'+i,date,start:9,end:10,offset:0}]}))});
 win=new Window();win.document.body.innerHTML=plannerTimelineHTML(data,{from:dates[1],to:dates[2],people:['a','b'],viewDays:7,hideOffHours:true,calendarHeight:700,nowLocal:{date:'2026-10-29',hour:12.5}},{id:'m',role:'admin'},plannerAssignments(data),[]);
 const weeks=[...win.document.querySelectorAll('.pw-week-scale')];
 expect(weeks.map(w=>w.querySelector('.pw-week-range').textContent)).toEqual(['Неделя26.10–01.11 · Показано 29.10–01.11','Неделя02.11–08.11 · Показано 02.11–02.11']);
 // Только дни периода; у всех столбцов недели одни часы (объединение рабочих окон, выходные не расширяют).
 const cols=weeks.map(w=>[...w.querySelectorAll('.pw-week-col')]);
 expect(cols.map(list=>list.map(c=>c.dataset.date))).toEqual([['2026-10-29','2026-10-30','2026-10-31','2026-11-01'],['2026-11-02']]);
 expect(new Set(cols[0].map(c=>c.dataset.start+'–'+c.dataset.end+'@'+c.dataset.scale)).size).toBe(1);
 expect(cols[0].map(c=>c.dataset.closed)).toEqual(['false','false','true','true']);
 expect([...cols[0][0].querySelectorAll('.pw-lane')].map(l=>l.dataset.person)).toEqual(['a','b']);
 // Брусок стоит по времени своего столбца, подпись — только время: день уже в шапке столбца.
 const bars=[...win.document.querySelectorAll('.pw-plan')],col=cols[0][0];
 expect(bars.map(b=>[b.dataset.part,b.closest('.pw-week-col').dataset.date])).toEqual([['p1','2026-10-29'],['p2','2026-11-02']]);
 expect(parseFloat(bars[0].style.top)).toBeCloseTo((9-Number(col.dataset.start))*Number(col.dataset.scale),3);
 expect(bars[0].textContent.trim()).toBe('09–10');
 expect([...weeks[0].querySelectorAll('.pw-week-day-label')].map(l=>l.textContent.trim())).toEqual(['чт29.10сегодня','пт30.10','сб31.10выходной','вс01.11выходной']);
 expect([...weeks[0].querySelectorAll('.pw-week-load')].map(l=>l.textContent.trim()+':'+l.dataset.load)).toEqual(['А 11%:ok','Б 0%:ok','А 0%:ok','Б 0%:ok']);
 expect(weeks[0].querySelectorAll('.pw-week-now')).toHaveLength(1);expect(weeks[1].querySelectorAll('.pw-week-now')).toHaveLength(0);
});
it('can group the desktop week by people: each person gets seven day columns under their own card',()=>{
 const dates=['2026-10-28','2026-10-29','2026-11-02','2026-11-03'];
 const data=normalizePlannerData({trips:[{id:'t'}],profiles:[{id:'a',full_name:'Анна'},{id:'b',full_name:'Борис'}],settings:{dayStart:7,dayEnd:16,toleranceH:1,weekend:[0,6]},groups:dates.map((date,i)=>({source_key:'road:'+i,trip_id:'t',kind:'road',people:['a'],parts:[{id:'p'+i,date,start:9,end:10,offset:0}]}))});
 const state={from:dates[1],to:dates[2],people:['a','b'],viewDays:7,hideOffHours:true,calendarHeight:700,nowLocal:{date:'2026-10-29',hour:12.5}};
 win=new Window();win.document.body.innerHTML=plannerTimelineHTML(data,{...state,weekGroup:'people'},{id:'m',role:'admin'},plannerAssignments(data),[]);
 const week=win.document.querySelector('.pw-week-scale');expect(week.dataset.group).toBe('people');
 expect(win.document.querySelector('.pw-crew-head').dataset.weekGroup).toBe('people');expect(win.document.querySelector('.pw-time-head').textContent).toBe('Люди');
 // У каждого человека свой блок из дней недели; в столбце дня — одна дорожка этого человека.
 const blocks=[...week.querySelectorAll('.pw-week-person')],days=['2026-10-29','2026-10-30','2026-10-31','2026-11-01'];
 expect(blocks.map(b=>b.dataset.person)).toEqual(['a','b']);
 expect(blocks.map(b=>[...b.querySelectorAll('.pw-week-col')].map(c=>c.dataset.date+':'+c.dataset.person))).toEqual([days.map(d=>d+':a'),days.map(d=>d+':b')]);
 expect([...week.querySelectorAll('.pw-week-col')].every(c=>c.querySelectorAll('.pw-lane').length===1&&c.querySelector('.pw-lane').dataset.person===c.dataset.person)).toBe(true);
 // Шапка дня — у каждого человека своя: одна загрузка, у выходного — без загрузки.
 const heads=[...week.querySelectorAll('.pw-week-person-head')];expect(heads.map(h=>h.querySelectorAll('.pw-week-day-head').length)).toEqual([4,4]);
 expect([...heads[0].querySelectorAll('.pw-week-load')].map(l=>l.textContent.trim())).toEqual(['А 11%','А 0%']);
 expect(week.querySelector('.pw-week-person[data-person=a] .pw-week-col[data-date="2026-10-29"] .pw-plan').dataset.part).toBe('p1');
 expect(week.querySelector('.pw-week-person[data-person=b] .pw-plan')).toBeNull();
 // «Сейчас» — в сегодняшнем столбце каждого человека.
 expect([...week.querySelectorAll('.pw-week-now')].map(n=>n.closest('.pw-week-col').dataset.person)).toEqual(['a','b']);
 // По умолчанию — «по дням»; один человек всегда без деления.
 win.document.body.innerHTML=plannerTimelineHTML(data,state,{id:'m',role:'admin'},plannerAssignments(data),[]);
 expect(win.document.querySelector('.pw-week-scale').dataset.group).toBe('days');expect(win.document.querySelector('.pw-crew-head').dataset.weekGroup).toBe('days');
 win.document.body.innerHTML=plannerTimelineHTML(data,{...state,people:['a'],weekGroup:'people'},{id:'m',role:'admin'},plannerAssignments(data),[]);
 expect(win.document.querySelector('.pw-week-scale').dataset.group).toBe('days');
});
