import {describe,it,expect} from 'vitest';
import {acceptedMinutes,initialChoice,choiceError,decidePayload,buildReviewFeed} from '../src/fin/gps-review.js';
import {stayFormHTML} from '../src/gps-record/view.js';

const row={id:'s1',status:'detected',gps_minutes:180,minutes:180,job_id:'j1',recovery_parts:[{key:'k1',minutes:60,accepted:null}],split:{state:'undecided',rows:[]}};
const tasks=[{task_id:'t1',job_id:'j1',number:101,title:'ТО'},{task_id:'t2',job_id:'j2',number:102,title:'Ремонт'}];

describe('GPS review decisions',()=>{
 it('counts GPS plus the accepted recovery',()=>{
  expect(acceptedMinutes(row,{recovery:'full'})).toBe(240);
  expect(acceptedMinutes(row,{recovery:'partial',partial:15})).toBe(195);
  expect(acceptedMinutes(row,{recovery:'reject'})).toBe(180);
  expect(acceptedMinutes(row,{decision:'ignore'})).toBe(180);
  expect(acceptedMinutes(row,{})).toBeNull();
 });
 it('picks the task of the stay request by default',()=>{
  expect(initialChoice(row,tasks).task).toBe('t1');
  expect(initialChoice({...row,job_id:null},tasks).task).toBe('');
 });
 it('distinguishes zero recovery from an empty or out-of-bounds edit',()=>{
  const edit=partial=>({recovery:'partial',partial,task:'t1'});
  for(const invalid of ['',null,undefined,-1,60.001,NaN]){
   expect(acceptedMinutes(row,edit(invalid))).toBeNull();
   expect(choiceError(row,edit(invalid),tasks)).toContain('от 0 до 60');
  }
  expect(acceptedMinutes(row,edit(0))).toBe(180);
  expect(choiceError(row,edit(0),tasks)).toBeNull();
  expect(acceptedMinutes(row,edit(60))).toBe(240);
 });
 it('requires a recovery decision and a task',()=>{
  expect(choiceError(row,{task:'t1'},tasks)).toContain('достройке');
  expect(choiceError(row,{recovery:'full',task:''},tasks)).toContain('задание');
  expect(choiceError(row,{recovery:'partial',partial:90,task:'t1'},tasks)).toContain('от 0 до 60');
  expect(choiceError(row,{recovery:'full',task:'t1'},tasks)).toBeNull();
  expect(choiceError(row,{decision:'ignore'},tasks)).toBeNull();
 });
 it('checks that split hours add up to the stay',()=>{
  expect(choiceError(row,{decision:'split',recovery:'full',split:{t1:3}},tasks)).toContain('Распределено 3 ч из 4 ч');
  expect(choiceError(row,{decision:'split',recovery:'full',split:{t1:3,t2:1}},tasks)).toBeNull();
 });
 it('builds the fin_stay_decide arguments',()=>{
  expect(decidePayload(row,{recovery:'full',task:'t1'})).toEqual({p_stay_id:'s1',p_decision:'task',p_task_hours:[{task_id:'t1'}],p_recovery:{mode:'full'},p_crew:null});
  expect(decidePayload(row,{recovery:'partial',partial:15,task:'t1'},['e1']).p_recovery).toEqual({mode:'partial',minutes:15});
  expect(decidePayload(row,{decision:'split',recovery:'reject',split:{t1:2,t2:1,t3:0}}).p_task_hours).toEqual([{task_id:'t1',hours:2},{task_id:'t2',hours:1}]);
  expect(decidePayload(row,{decision:'ignore'})).toMatchObject({p_decision:'ignore',p_task_hours:[],p_recovery:null});
 });
 it('interleaves roads between stays with measured kilometres',()=>{
  const trip={started_at:'2026-10-05T05:00:00Z',finished_at:'2026-10-05T15:00:00Z'};
  const track={segments:[{kind:'track',km:12.5,fromTs:'2026-10-05T05:00:00Z',toTs:'2026-10-05T06:00:00Z'},{kind:'gap',km:0,fromTs:'2026-10-05T09:00:00Z',toTs:'2026-10-05T10:00:00Z'}]};
  const stays=[{id:'a',stay_from:'2026-10-05T06:00:00Z',stay_to:'2026-10-05T08:00:00Z'},{id:'b',stay_from:'2026-10-05T11:00:00Z',stay_to:'2026-10-05T12:00:00Z'}];
  const feed=buildReviewFeed({trip,track,stays,name:s=>s.id.toUpperCase()});
  expect(feed.map(i=>i.kind==='road'?i.title:i.id)).toEqual(['Старт → A','a','A → B','b','B → Финиш']);
  expect(feed[0].km).toBe(12.5);
  expect(feed.filter(i=>i.kind==='road'&&!i.measured)).toHaveLength(2);
 });
 it('renders recovery choices only when the stay has a recovery',()=>{
  expect(stayFormHTML({row,choice:{recovery:'full',task:'t1'},tasks})).toContain('data-gr-recovery="partial"');
  expect(stayFormHTML({row:{...row,recovery_parts:[]},choice:{task:'t1'},tasks})).not.toContain('data-gr-recovery');
  expect(stayFormHTML({row,choice:{decision:'split',recovery:'full',split:{}},tasks})).toContain('data-gr-split="t2"');
 });
});

it('checks each gap and restores individual decisions while the RPC keeps hours',()=>{
 const stay={...row,recovery:'partial',recovery_parts:[{key:'a',minutes:30,accepted:30},{key:'b',minutes:20,accepted:5}]};
 const choice=initialChoice(stay,tasks);
 expect(acceptedMinutes(stay,choice)).toBe(215);
 expect(decidePayload(stay,choice).p_recovery).toEqual({mode:'partial',parts:{a:30,b:5}});
 choice.intervals[0].recovery='reject';
 expect(acceptedMinutes(stay,choice)).toBe(185);
 choice.intervals[1].partial=21;
 expect(choiceError(stay,choice,tasks)).toContain('каждому');
 const html=stayFormHTML({row:stay,choice:{...choice,decision:'split',split:{t1:2}},tasks});
 expect(html).toContain('value="120"');
 expect(html).toContain('Разделить');
 expect(html.match(/data-gr-recovery="full"/g)).toHaveLength(2);
});

it('shows a one-thousandth difference in split hours instead of two identical amounts',()=>{
 expect(choiceError(row,{decision:'split',recovery:'full',split:{t1:3,t2:0.999}},tasks)).toContain('3,999 ч из 4 ч');
 expect(choiceError(row,{decision:'split',recovery:'full',split:{t1:3,t2:1.001}},tasks)).toContain('4,001 ч из 4 ч');
});
