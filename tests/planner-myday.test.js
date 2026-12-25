import {it,expect} from 'vitest';
import {plannerMyDayItems,plannerMyDayHTML} from '../src/planner-myday.js';
import {plannerAssignments} from '../src/core/planner-workspace.js';

// П. 10: «Мой день» инженера — его участки за день по времени: прошло, сейчас, дальше; действие — у текущего или следующего.
const day='2026-10-05',me='a',now={date:day,hour:13};
const trip={id:'t',number:58,status:'in_progress',lead_engineer:me,engineer_ids:[me]};
const order={id:'o',number:101,title:'Диагностика насоса',status:'assigned',job_id:'j',lead_engineer:me,engineer_ids:[me]};
const group=(key,kind,parts,extra={})=>({source_key:key,kind,people:[me],trip_id:'t',order_id:kind==='work'?'o':null,parts,...extra});
const data=(extra={})=>({groups:[
 group('road:t:0','road',[{id:'r0',date:day,start:7,end:9,offset:0}]),
 group('work:o','work',[{id:'w',date:day,start:9,end:15,offset:0}]),
 group('road:t:1','road',[{id:'r1',date:day,start:15,end:17,offset:0}])],
 orders:[order],trips:[trip],links:[{trip_id:'t',order_id:'o'}],requests:[{id:'j',clients:{name:'Водоканал'}}],profiles:[],settings:{dayStart:7,dayEnd:16,staffDay:{}},...extra});
const facts=[{kind:'stop',date:day,start:10.5,end:12,people:[me],trip_id:'t',order_id:'o'},{kind:'road',date:day,start:7.1,end:8.9,people:[me],trip_id:'t'}];

it('orders the day by time, marks what is past, now and next, and puts the focus on the current item',()=>{
 const d=data(),items=plannerMyDayItems(d,plannerAssignments(d),me,day,now);
 expect(items.map(i=>[i.row.id,i.phase,!!i.focus,i.last])).toEqual([['r0','done',false,false],['w','current',true,false],['r1','next',false,true]]);
 // До начала дня в фокусе первый пункт; на прошлый день — всё прошло, фокуса нет.
 expect(plannerMyDayItems(d,plannerAssignments(d),me,day,{date:day,hour:6}).find(i=>i.focus).row.id).toBe('r0');
 expect(plannerMyDayItems(d,plannerAssignments(d),me,day,{date:'2026-10-06',hour:8}).some(i=>i.focus)).toBe(false);
});

it('shows the road done by GPS, the work with the client and the GPS arrival, and the main action only on the focus item',()=>{
 const d=data(),html=plannerMyDayHTML(d,plannerAssignments(d),facts,{person:me,date:day,now,action:item=>`<button class="act">${item.row.id}</button>`});
 expect(html).toContain('<h2>Мой день</h2><p>Пн, 5 октября · 3 пункта · выезд №58</p>');
 expect(html).toContain('>Дорога · Выезд №58</button><span class="pw-myday-sub">Готово по GPS</span>');
 expect(html).toContain('>№101 · Диагностика насоса</button><span class="pw-myday-sub">Водоканал · на объекте с 10:30</span>');
 expect(html).toContain('>Дорога обратно</button><span class="pw-myday-sub">Выезд №58</span>');
 expect([...html.matchAll(/class="act">(\w+)</g)].map(m=>m[1])).toEqual(['w']);
 expect(html.match(/data-focus="true"/g)).toHaveLength(1);expect(html.match(/pw-myday-done/g)).toHaveLength(1);
 expect(html).toContain('data-pw="choose-part" data-key="work:o" data-part="w" data-person="a">Подробнее');
});

it('warns when the work runs over the plan, names the absence and shows an empty day',()=>{
 const late=data({orders:[{...order,status:'in_progress'}]}),html=plannerMyDayHTML(late,plannerAssignments(late),facts,{person:me,date:day,now:{date:day,hour:15.75}});
 expect(html).toContain('Водоканал · на объекте с 10:30 · в работе');expect(html).toContain('Идёт дольше плана на 45 мин');
 const away=data({groups:[],settings:{dayStart:7,dayEnd:16,staffDay:{[me+'|'+day]:{start_h:0,end_h:0,tol_h:0,absence:'vacation',absence_prev:{row:false}}}}});
 const empty=plannerMyDayHTML(away,[],[],{person:me,date:day,now});
 expect(empty).toContain('<p>Пн, 5 октября</p>');expect(empty).toContain('class="pw-myday-absence"');expect(empty).toContain('На этот день в графике ничего нет.');
});
