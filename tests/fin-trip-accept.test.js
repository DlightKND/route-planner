import {describe,it,expect} from 'vitest';
import {buildSplitDraft,splitDraftError} from '../src/fin/trip-accept.js';

describe('trip acceptance split drafts',()=>{
 const tasks=[{task_id:'a'},{task_id:'b'},{task_id:'c'}];
 it('gives the whole stay to the first candidate by default',()=>{
  const draft=buildSplitDraft({stay_id:'s1',hours:4.5671,candidates:['b','c']},tasks);
  expect(draft).toEqual({stayId:'s1',hours:4.567,rows:[{task_id:'b',hours:4.567},{task_id:'c',hours:0}]});
  expect(splitDraftError(draft)).toBe('');
 });
 it('falls back to all trip tasks when the server names no candidates',()=>{
  const draft=buildSplitDraft({stay_id:'s2',hours:2,candidates:[]},tasks);
  expect(draft.rows.map(r=>r.task_id)).toEqual(['a','b','c']);
 });
 it('requires the split to equal the accepted stay hours',()=>{
  const draft={stayId:'s',hours:3,rows:[{task_id:'a',hours:1},{task_id:'b',hours:1.5}]};
  expect(splitDraftError(draft)).toMatch(/должна равняться/);
  draft.rows[1].hours=2;
  expect(splitDraftError(draft)).toBe('');
  draft.rows[1].hours=-1;
  expect(splitDraftError(draft)).toBe('Часы не могут быть отрицательными.');
 });
});
