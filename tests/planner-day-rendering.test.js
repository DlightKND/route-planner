import {it,expect,afterEach,vi} from 'vitest';
import {Window} from 'happy-dom';
import {normalizePlannerData,plannerAssignments} from '../src/core/planner-workspace.js';
import {plannerTimelineHTML} from '../src/planner-view.js';

let win;
afterEach(async()=>{await win?.happyDOM.close();});
const manager={id:'manager',role:'admin'};
function calendar({actor=manager,zoom=18,scale=45,from='2026-10-23',to='2026-10-26',showFact=true,groups=[],facts=[],staffDay={}}={}){
 const data=normalizePlannerData({trips:[{id:'t'}],profiles:[{id:'a'},{id:'b'}],groups,settings:{dayStart:7,dayEnd:16,toleranceH:1,weekend:[0,6],staffDay}});
 win=new Window();win.document.body.innerHTML=plannerTimelineHTML(data,{from,to,people:['a','b'],hideOffHours:true,showFact,viewDays:1,calendarHeight:600,zoom,scale},actor,plannerAssignments(data),facts);
 return win.document;
}
function boundedZones(doc){
 for(const day of doc.querySelectorAll('.pw-day')){
  const height=parseFloat(day.querySelector('.pw-day-body').style.height);
  for(const zone of day.querySelectorAll('.pw-zone')){
   expect(parseFloat(zone.style.top),day.dataset.date).toBeGreaterThanOrEqual(0);
   expect(parseFloat(zone.style.top)+parseFloat(zone.style.height),day.dataset.date).toBeLessThanOrEqual(height+.001);
  }
 }
}
it.each([0,18,60,null])('keeps empty weekend shading inside its compressed day at zoom %s',zoom=>{
 const doc=calendar({zoom});boundedZones(doc);
 for(const date of ['2026-10-24','2026-10-25']){
  const day=doc.querySelector(`[data-date="${date}"]`);
  expect(parseFloat(day.querySelector('.pw-day-body').style.height)).toBe(72);
  expect(day.dataset.closed).toBe('true');
  expect(day.querySelector('.pw-closed-day').textContent).toBe('Выходной');
 }
 for(const date of ['2026-10-23','2026-10-26'])expect(doc.querySelector(`[data-date="${date}"]`).dataset).toMatchObject({start:'7',end:'17',closed:'false'});
});
it('uses individual Sunday hours without expanding empty Saturday or the following Monday',()=>{
 const doc=calendar({staffDay:{'b|2026-10-25':{start_h:10,end_h:14,tol_h:.5}}});boundedZones(doc);
 expect(doc.querySelector('[data-date="2026-10-25"]').dataset).toMatchObject({start:'10',end:'14.5',closed:'false'});
 expect(doc.querySelector('[data-date="2026-10-24"]').dataset.closed).toBe('true');
 expect(doc.querySelector('[data-date="2026-10-26"]').dataset).toMatchObject({start:'7',end:'17'});
});
it('keeps booked weekend work and visible GPS, and removes hidden GPS from the frame',async()=>{
 const options={from:'2026-10-24',to:'2026-10-24',groups:[{source_key:'road:t',kind:'road',trip_id:'t',people:['a'],parts:[{id:'r',date:'2026-10-24',start:19,end:20,offset:0}]}],facts:[{id:'gps',source_id:'gps',date:'2026-10-24',start:22,end:23,people:['a'],kind:'road',source:'gps'}]};
 const doc=calendar(options);boundedZones(doc);
 expect(doc.querySelector('.pw-day').dataset).toMatchObject({start:'19',end:'23',closed:'false'});
 expect(doc.querySelectorAll('.pw-plan,.pw-fact-mark')).toHaveLength(2);
 await win.happyDOM.close();
 const hidden=calendar({...options,showFact:false});boundedZones(hidden);
 expect(hidden.querySelector('.pw-day').dataset).toMatchObject({start:'19',end:'20',closed:'false'});
 expect(hidden.querySelector('.pw-fact-mark')).toBeNull();
});
it('keeps an engineer weekend compact between personal working days',()=>{
 const doc=calendar({actor:{id:'a',role:'engineer'}});boundedZones(doc);
 expect(doc.querySelector('[data-date="2026-10-24"]').dataset.closed).toBe('true');
 expect(doc.querySelector('[data-date="2026-10-26"]').dataset).toMatchObject({start:'7',end:'17'});
});

// Редизайн 23.12: брусок, шапка дорожки, строка дня, ночные полосы.
function richCalendar(){
 vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2026-10-26T09:00:00Z'));
 const groups=[{source_key:'work:o:t',kind:'work',order_id:'o',trip_id:'t',people:['a','b'],parts:[{id:'w',date:'2026-10-26',start:9,end:15,offset:0}]},{source_key:'work:o:base',kind:'work',order_id:'o',trip_id:null,people:['a'],parts:[{id:'busy',date:'2026-10-26',start:11,end:13,offset:0}]}];
 const data=normalizePlannerData({orders:[{id:'o',number:7,title:'Ремонт',status:'assigned',work_mode:'onsite'}],trips:[{id:'t'}],profiles:[{id:'a',full_name:'Анна Смирнова'},{id:'b',full_name:'Иван Коваленко'}],groups,settings:{dayStart:7,dayEnd:16,toleranceH:1,weekend:[0,6],staffDay:{}}});
 const facts=[{id:'s',source_id:'s',stay_id:'s',kind:'stop',source:'gps',date:'2026-10-26',start:10.5,end:12,people:['a'],trip_id:'t',order_id:'o'}];
 win=new Window();try{win.document.body.innerHTML=plannerTimelineHTML(data,{from:'2026-10-26',to:'2026-10-26',people:['a','b'],hideOffHours:true,showFact:true,viewDays:1,calendarHeight:600,zoom:26,nowLocal:{date:'2026-10-26',hour:12}},manager,plannerAssignments(data),facts);}finally{vi.useRealTimers();}
 return win.document;
}
it('marks warnings with a counted badge and keeps every card line in flow',()=>{
 const doc=richCalendar(),busy=doc.querySelector('.pw-plan[data-part=busy]'),flag=busy.querySelector('.pw-plan-flag');
 expect(flag.textContent).toBe('1');expect(flag.dataset.tone).toBe('danger');expect(flag.getAttribute('title')).toContain('Двойная занятость');
 expect(busy.dataset.flags).toBe('1');expect(busy.getAttribute('aria-label')).toContain('Двойная занятость');
 expect(busy.querySelector('.pw-plan-notes .pw-plan-conflict')).not.toBeNull();
 expect(busy.querySelector('div')).toBeNull();
 const order=['event-time','entity-event-title','entity-event-client','pw-plan-notes','pw-plan-hint','event-footer'];
 const work=doc.querySelector('.pw-plan[data-part=w][data-person=a]');expect([...work.children].map(c=>c.classList[0])).toEqual(order);
 expect(work.querySelector('.pw-plan-hint').textContent).toBe('На объекте с 10:30 по GPS · работа не начата');
 expect(doc.querySelector('.pw-plan[data-part=w][data-person=b] .pw-plan-hint')).toBeNull();
});
it('heads each lane with initials, busy-of-capacity load and the person\'s own warnings',()=>{
 const doc=richCalendar(),[anna,ivan]=doc.querySelectorAll('.pw-crew');
 expect(anna.querySelector('.pw-avatar').textContent).toBe('АС');expect(anna.querySelector('.load-value').textContent).toBe('6:00 из 9:00 ч · 67 %');expect(anna.dataset.load).toBe('ok');
 expect(anna.querySelector('.pw-crew-flag').textContent).toBe('1');expect(ivan.querySelector('.pw-crew-flag')).toBeNull();
});
it('pins a day bar with hours per lane and folds the night into bands',()=>{
 const doc=richCalendar(),day=doc.querySelector('.pw-day'),bar=day.querySelector('.pw-day-bar');
 expect(bar.dataset.today).toBe('true');expect(bar.querySelector('.pw-day-date-stack small').textContent).toBe('Пн');expect(bar.querySelector('.pw-day-date-stack strong').textContent).toBe('26.10');expect(bar.querySelector('.pw-company-day').getAttribute('title')).toContain('Понедельник, 26 октября');expect(bar.querySelector('.pw-day-title')).toBeNull();expect(bar.querySelector('.pw-today-chip').textContent).toBe('сегодня');
 expect([...bar.querySelectorAll('[data-pw=workday-edit]')].map(b=>b.textContent)).toEqual(['07:00–16:00 · до 17:00','07:00–16:00 · до 17:00']);
 expect([...day.querySelectorAll('[data-pw=night]')].map(b=>[b.dataset.edge,b.textContent])).toEqual([['top','00–07нерабочее время'],['bottom','17–24нерабочее время']]);
 expect(day.dataset.night).toBe('folded');expect(doc.querySelector('.pw-sr').textContent).toContain('свёрнуто');
});
