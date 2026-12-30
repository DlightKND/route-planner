import {describe,it,expect} from 'vitest';
import {applySuggestion,buildFactDraft,canCloseFact,draftPeopleTotals,sourceKey} from '../src/fin/task-fact.js';

const view={works:[
 {id:'w1',status:'planned',norm_hours:6,materials:[{id:'m1',qty_plan:2,unit:'шт'}]},
 {id:'w2',status:'done',norm_hours:3,materials:[]}
]};
const source={trip_id:'t1',people:[{profile_id:'ivan',full_name:'Иван',available:7.79},{profile_id:'anna',full_name:'Анна',available:6.29}],
 facts:[{work_id:'w2',hours:{anna:1}}],materials:[{material_id:'m1',qty:1.5}]};

describe('task fact draft',()=>{
 it('starts from saved facts, statuses and material usage',()=>{
  const d=buildFactDraft(view,source);
  expect(d.works).toEqual([{work_id:'w1',done:false,hours:{},revenue_override:null},{work_id:'w2',done:true,hours:{anna:1},revenue_override:null}]);
  expect(d.materials).toEqual([{material_id:'m1',work_id:'w1',qty:1.5}]);
 });
 it('applies the norms suggestion and recomputes each person remainder',()=>{
  const d=buildFactDraft(view,source);
  applySuggestion(d,[{work_id:'w1',profile_id:'ivan',hours:5.193},{work_id:'w2',profile_id:'ivan',hours:2.597},{work_id:'w1',profile_id:'anna',hours:4.193},{work_id:'w2',profile_id:'anna',hours:2.097}]);
  const totals=draftPeopleTotals(source,d);
  expect(totals.map(p=>[p.profile_id,p.distributed,p.remainder])).toEqual([['ivan',7.79,0],['anna',6.29,0]]);
 });
 it('shows overdraw as a negative remainder and depot as unlimited',()=>{
  const d=buildFactDraft(view,source);d.works[0].hours.ivan=9;
  expect(draftPeopleTotals(source,d)[0].remainder).toBe(-1.21);
  const depot={trip_id:null,people:[{profile_id:'ivan',full_name:'Иван',available:null}]};
  expect(draftPeopleTotals(depot,d)[0].remainder).toBeNull();
  expect(sourceKey(depot)).toBe('depot');
 });
 it('never erases the manual hours of a person without a matching suggestion',()=>{
  const d=buildFactDraft(view,source);
  d.works[1].hours.ivan=2;
  applySuggestion(d,[{work_id:'w1',profile_id:'ivan',hours:7.79}]);
  expect(d.works.map(w=>w.hours)).toEqual([{ivan:7.79},{anna:1}]);
  applySuggestion(d,[]);
  expect(draftPeopleTotals(source,d).map(p=>p.distributed)).toEqual([7.79,1]);
 });
 it('skips the whole suggestion for a person if any destination is outside the source',()=>{
  const d=buildFactDraft(view,{...source,work_ids:['w2']});
  applySuggestion(d,[{work_id:'w1',profile_id:'anna',hours:4.193},{work_id:'w2',profile_id:'anna',hours:2.097}]);
  expect(d.works[0].hours).toEqual({anna:1});
 });
});

it('only sends selected works, even when the selected list is empty',()=>{
 const draft=buildFactDraft(view,{...source,work_ids:['w2']});
 expect(draft.works.map(w=>w.work_id)).toEqual(['w2']);
 expect(draft.materials).toEqual([]);
 expect(buildFactDraft(view,{...source,work_ids:[]}).works).toEqual([]);
});
it('preserves an explicit zero and requires a saved depot decision',()=>{
 const draft=buildFactDraft(view,{...source,facts:[{work_id:'w2',revenue_override:0}]});
 expect(draft.works[1].revenue_override).toBe(0);
 const depot={editable:true,is_depot:true};
 expect(canCloseFact(depot,false)).toBe(false);
 expect(canCloseFact({...depot,depot_accepted:true},true)).toBe(false);
 expect(canCloseFact({...depot,depot_accepted:true},false)).toBe(true);
});

it('blocks closing when work hours exceed the corrected presence of one person',()=>{
 const trip={accepted:true,trip_id:'t',people:[{remainder:-0.5},{remainder:0.5}]};
 expect(canCloseFact({editable:true,sources:[trip]},false)).toBe(false);
 trip.people[0].remainder=0;
 expect(canCloseFact({editable:true,sources:[trip]},false)).toBe(true);
});

it('keeps quantities separate per destination and excludes unrelated works',()=>{
 const materials=[{material_id:'m1',work_id:'w1',qty:1},{material_id:'m1',work_id:'w2',qty:2}];
 const incoming={...source,materials:[...materials,{material_id:'m1',work_id:'w9',qty:99}]};
 expect(buildFactDraft(view,incoming).materials).toEqual(materials);
 expect(buildFactDraft(view,{...incoming,work_ids:['w1']}).materials).toEqual([materials[0]]);
 expect(buildFactDraft(view,{...incoming,work_ids:['w2']}).materials).toEqual([]);
});
