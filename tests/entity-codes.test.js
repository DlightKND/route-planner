import {afterEach,describe,expect,it,vi} from 'vitest';
import {codeMatches,codeSearchText,entityCode,loadEntityCodes,orderCode,rememberCodes,requestLabel,resetEntityCodes,tripCode,tripLabel} from '../src/entity-codes.js';

afterEach(()=>resetEntityCodes());

describe('entity codes',()=>{
 it('shows the stored code of a row',()=>{
  expect(requestLabel({id:'j1',number:33,code:'С-З-211226-01'})).toBe('Заявка С-З-211226-01');
  expect(tripCode({number:16,code:'С-В-061126-01'})).toBe('С-В-061126-01');
 });

 it('finds the code by id or by the previous number for RPC payloads',()=>{
  rememberCodes([{id:'o1',number:38,code:'С-Д-121026-01'},{id:'j1',number:38,code:'С-З-011026-01'}]);
  expect(orderCode('o1')).toBe('С-Д-121026-01');
  expect(orderCode({id:'o1'})).toBe('С-Д-121026-01');
  // Прежние номера у разных видов совпадают — вид записи разделяет их.
  expect(orderCode(38)).toBe('С-Д-121026-01');
  expect(entityCode('job',{number:38})).toBe('С-З-011026-01');
  expect(requestLabel(undefined,'j1')).toBe('Заявка С-З-011026-01');
 });

 it('falls back to the previous number, never to a fragment of an id',()=>{
  expect(orderCode({id:'8b1f0c2e-aaaa',number:12})).toBe('№12');
  expect(orderCode('8b1f0c2e-aaaa')).toBe('—');
  expect(tripLabel(undefined,'8b1f0c2e-aaaa')).toBe('Выезд');
 });

 it('searches by part of the code and by the whole previous number',()=>{
  const job={id:'j1',number:33,code:'С-З-211226-01'};
  expect(['с-з-2112','сз211226','211226-01','№33','33',' № 33'].map(q=>codeMatches('job',job,q))).toEqual([true,true,true,true,true,true]);
  expect(codeMatches('job',job,'3')).toBe(false);
  expect(codeSearchText('job',job)).toContain('С-З-211226-01');
 });

 it('loads the directory from the server function and falls back to the tables',async()=>{
  const rpc=vi.fn(async()=>({data:[{id:'t1',kind:'trip',number:25,code:'С-В-211226-01'}],error:null}));
  await loadEntityCodes({rpc,from:()=>{throw Error('tables are not read when the function answers');}});
  expect(tripCode(25)).toBe('С-В-211226-01');

  resetEntityCodes();
  const rows={jobs:[{id:'j1',number:1,code:'С-З-101126-01'}],service_orders:[],trips:[]};
  const from=table=>({select:()=>({range:async()=>({data:rows[table],error:null})})});
  await loadEntityCodes({rpc:async()=>({data:null,error:{code:'PGRST202'}}),from});
  expect(requestLabel({number:1})).toBe('Заявка С-З-101126-01');
 });

 it('uses the saved directory offline',async()=>{
  const cache={get:async()=>[{id:'o1',number:5,code:'С-Д-101126-02'}],set:vi.fn()};
  await loadEntityCodes({rpc:async()=>{throw Error('offline');}},{cache});
  expect(orderCode(5)).toBe('С-Д-101126-02');
  expect(cache.set).not.toHaveBeenCalled();
 });
});
