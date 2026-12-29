import {it,expect,afterEach} from 'vitest';
import {Window} from 'happy-dom';
import {normalizePlannerData,plannerAssignments} from '../src/core/planner-workspace.js';
import {plannerWeeks,plannerTimelineHTML,plannerLayout,plannerScaleLabel} from '../src/planner-view.js';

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
 expect(sections[0].querySelector('.pw-plan').textContent).toContain('09:00–10:00');expect(sections[0].querySelector('.pw-week-day-label .pw-day-disclosure').textContent).toBe('чт29.10');
 expect(sections[1].querySelector('.pw-plan').textContent).toContain('09:00–10:00');expect(sections[1].querySelector('.pw-week-day-label .pw-day-disclosure').textContent).toBe('пн02.11');expect(win.document.querySelector('.pw-time-head').textContent).toBe('День');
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
it('puts 2–6 days side by side in blocks on a desktop and keeps stacked days on a phone and for one day',()=>{
 const dates=['2026-10-05','2026-10-07','2026-10-11'];
 const data=normalizePlannerData({trips:[{id:'t'}],profiles:[{id:'a',full_name:'Анна'},{id:'b',full_name:'Борис'}],settings:{dayStart:7,dayEnd:16,toleranceH:1,weekend:[0,6]},groups:dates.map((date,i)=>({source_key:'road:'+i,trip_id:'t',kind:'road',people:['a'],parts:[{id:'p'+i,date,start:9,end:10,offset:0}]}))});
 const base={from:'2026-10-05',to:'2026-10-11',people:['a','b'],hideOffHours:true,calendarHeight:700,nowLocal:{date:'2026-10-05',hour:12.5}};
 // Правило раскладки: телефон — дни друг под другом, неделя — списком; компьютер — 1 день секциями, 2–6 дней и неделя рядом.
 expect([0.6,1.2,1.6,3,6.4,6.9,7,20].map(viewDays=>plannerLayout({...base,viewDays}))).toEqual(['days','days','columns:2','columns:3','columns:6','columns:6','columns:7','columns:7']);
 expect([1.6,3,7].map(viewDays=>plannerLayout({...base,viewDays,mobile:true}))).toEqual(['days','days','week-list']);
 expect(plannerScaleLabel({...base,viewDays:6.9})).toBe('6 дней');expect(plannerScaleLabel({...base,viewDays:3.2})).toBe('3 дня');
 win=new Window();win.document.body.innerHTML=plannerTimelineHTML(data,{...base,viewDays:3},{id:'m',role:'admin'},plannerAssignments(data),[]);
 const blocks=[...win.document.querySelectorAll('.pw-week-scale')];
 expect(blocks.map(b=>b.dataset.days)).toEqual(['3','3','3']);
 expect(blocks.map(b=>b.querySelector('.pw-week-range').textContent)).toEqual(['3 дня05.10–07.10','3 дня08.10–10.10','1 день11.10']);
 expect(blocks.map(b=>[...b.querySelectorAll('.pw-week-col')].map(c=>c.dataset.date))).toEqual([['2026-10-05','2026-10-06','2026-10-07'],['2026-10-08','2026-10-09','2026-10-10'],['2026-10-11']]);
 expect([...blocks[0].querySelectorAll('.pw-week-col')].every(c=>[...c.querySelectorAll('.pw-lane')].map(l=>l.dataset.person).join()==='a,b')).toBe(true);
 expect([...win.document.querySelectorAll('.pw-plan')].map(b=>b.closest('.pw-week-col').dataset.date)).toEqual(dates);
 expect(win.document.querySelector('.pw-crew-head').classList.contains('pw-crew-week')).toBe(true);expect(win.document.querySelector('.pw-time-head').textContent).toBe('Люди');
 expect(win.document.querySelectorAll('.pw-day')).toHaveLength(0);
 // Телефон и один день — прежние секции дней.
 for(const state of [{...base,viewDays:3,mobile:true},{...base,viewDays:1}]){win.document.body.innerHTML=plannerTimelineHTML(data,state,{id:'m',role:'admin'},plannerAssignments(data),[]);expect(win.document.querySelectorAll('.pw-week-scale')).toHaveLength(0);expect(win.document.querySelectorAll('.pw-day')).toHaveLength(7);}
});
it('shows everybody\u2019s load under each day of the phone week list: absence by its reason, nothing on a day off',()=>{
 const data=normalizePlannerData({trips:[{id:'t'}],profiles:[{id:'a',full_name:'Анна Смирнова'},{id:'b',full_name:'Борис Петров'}],settings:{dayStart:7,dayEnd:16,toleranceH:1,weekend:[0,6],staffDay:{'b|2026-10-07':{start_h:0,end_h:0,tol_h:0,absence:'vacation'}}},groups:[{source_key:'road:1',trip_id:'t',kind:'road',people:['a'],parts:[{id:'p1',date:'2026-10-05',start:9,end:13.5,offset:0}]}]});
 win=new Window();win.document.body.innerHTML=plannerTimelineHTML(data,{from:'2026-10-05',to:'2026-10-11',people:['a','b'],viewDays:7,mobile:true},{id:'m',role:'admin'},plannerAssignments(data),[]);
 const row=date=>win.document.querySelector(`.pw-week-day[data-date="${date}"]`),loads=date=>[...row(date).querySelectorAll('.pw-week-row-loads .pw-week-load')].map(l=>l.textContent.trim()+':'+l.dataset.load);
 // Загрузка — под подписью дня, у всех людей; доля рабочего фонда дня (9 ч), тон — как в шапке недели шкалой.
 expect(row('2026-10-05').querySelector('.pw-week-day-label .pw-week-row-loads')).not.toBeNull();
 expect(loads('2026-10-05')).toEqual(['АС 50%:ok','БП 0%:ok']);
 expect(loads('2026-10-07')).toEqual(['АС 0%:ok','БП отпуск:ok']);
 expect(row('2026-10-07').querySelector('.pw-week-load[data-person=b]').getAttribute('title')).toBe('Борис Петров: Отпуск');
 expect(row('2026-10-10').querySelector('.pw-week-row-loads')).toBeNull();
});
it('shows each person\u2019s day load in the day separator row of the day scale, with the same tones as the week',()=>{
 const data=normalizePlannerData({trips:[{id:'t'}],profiles:[{id:'a',full_name:'Анна Смирнова'},{id:'b',full_name:'Борис Петров'}],settings:{dayStart:7,dayEnd:16,toleranceH:1,weekend:[0,6]},groups:[{source_key:'road:1',trip_id:'t',kind:'road',people:['a'],parts:[{id:'p1',date:'2026-10-05',start:7,end:17,offset:0}]},{source_key:'road:2',trip_id:'t',kind:'road',people:['b'],parts:[{id:'p2',date:'2026-10-05',start:9,end:12,offset:0}]}]});
 win=new Window();win.document.body.innerHTML=plannerTimelineHTML(data,{from:'2026-10-05',to:'2026-10-10',people:['a','b'],viewDays:1,zoom:30,calendarHeight:700},{id:'m',role:'admin'},plannerAssignments(data),[]);
 const cells=date=>[...win.document.querySelector(`.pw-day[data-date="${date}"] .pw-day-bar`).querySelectorAll('.pw-day-bar-cell')];
 const loads=date=>cells(date).map(c=>{const l=c.querySelector('.pw-day-load'),bar=c.querySelector('.pw-day-load-bar');return l?[l.textContent,l.dataset.load,bar.dataset.load,bar.firstElementChild.style.width].join(' '):null;});
 // 10 ч из 9 — перегруз, полоса упирается в край; 3 ч из 9 — треть.
 expect(loads('2026-10-05')).toEqual(['111% over over 100%','33% ok ok 33%']);
 expect(cells('2026-10-05')[0].querySelector('.pw-day-load').getAttribute('title')).toBe('Анна Смирнова: 10:00 из 9:00 ч · 111 %');
 // Процент стоит перед часами дня, кнопка часов остаётся последней; дата не дублируется в первой дорожке.
 expect([...cells('2026-10-06')[0].children].map(e=>e.className)).toEqual(['pw-day-load','pw-day-load-bar','pw-day-hours']);
 expect(loads('2026-10-10')).toEqual([null,null]);
 // В неделе у даты одна кнопка; «Календарь компании» раскрывается внутри панели дня.
 win.document.body.innerHTML=plannerTimelineHTML(data,{from:'2026-10-05',to:'2026-10-11',people:['a','b'],viewDays:7,calendarHeight:700},{id:'m',role:'admin'},plannerAssignments(data),[]);
 expect(win.document.querySelectorAll('.pw-week-day-label [data-pw=company-day]')).toHaveLength(0);
 expect(win.document.querySelectorAll('.pw-week-settings .pw-week-company-setting [data-pw=company-day]')).toHaveLength(7);
});

