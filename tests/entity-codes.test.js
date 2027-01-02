import {afterEach,describe,expect,it,vi} from 'vitest';
import {codeMatches,codeSearchText,entityCode,entityLabel,gpsCode,loadEntityCodes,orderCode,rememberCodes,requestLabel,resetEntityCodes,tripCode,tripLabel} from '../src/entity-codes.js';

afterEach(()=>resetEntityCodes());

describe('entity codes',()=>{
 it('shows the stored code of a row',()=>{
  expect(requestLabel({id:'j1',number:33,code:'DLS-REQ-21/12/26-01'})).toBe('Заявка DLS-REQ-21/12/26-01');
  expect(tripCode({number:16,code:'DLS-TRP-06/11/26-01'})).toBe('DLS-TRP-06/11/26-01');
  expect(entityLabel('gps',{code:'DLS-GPS-09/11/26-01'})).toBe('GPS-запись DLS-GPS-09/11/26-01');
 });

 it('finds the code by id or by the previous number for RPC payloads',()=>{
  rememberCodes([{id:'o1',number:38,code:'DLS-TSK-12/10/26-01'},{id:'j1',number:38,code:'DLS-REQ-01/10/26-01'}]);
  expect(orderCode('o1')).toBe('DLS-TSK-12/10/26-01');
  expect(orderCode({id:'o1'})).toBe('DLS-TSK-12/10/26-01');
  // Прежние номера у разных видов совпадают — вид записи разделяет их.
  expect(orderCode(38)).toBe('DLS-TSK-12/10/26-01');
  expect(entityCode('job',{number:38})).toBe('DLS-REQ-01/10/26-01');
  expect(requestLabel(undefined,'j1')).toBe('Заявка DLS-REQ-01/10/26-01');
 });

 it('understands the Cyrillic codes of the first hours of the switch',()=>{
  rememberCodes([{id:'t1',number:16,code:'С-В-061126-01'}]);
  expect(tripCode(16)).toBe('С-В-061126-01');
 });

 it('names GPS records: a track by its code, a trip record by the trip gps code',()=>{
  rememberCodes([{id:'t1',number:16,code:'DLS-TRP-06/11/26-01',gps_code:'DLS-GPS-09/11/26-01'}]);
  expect(gpsCode(undefined,'trip:t1')).toBe('DLS-GPS-09/11/26-01');
  expect(gpsCode({id:'t1',gps_code:'DLS-GPS-09/11/26-01'})).toBe('DLS-GPS-09/11/26-01');
  expect(gpsCode({id:'u1',code:'DLS-GPS-02/01/27-03'},'u1')).toBe('DLS-GPS-02/01/27-03');
  // Номер выезда не выдаётся за номер записи.
  expect(gpsCode({id:'t2',code:'DLS-TRP-06/11/26-02'},'trip:t2')).toBe('—');
  expect(tripCode('t1')).toBe('DLS-TRP-06/11/26-01');
 });

 it('falls back to the previous number, never to a fragment of an id',()=>{
  expect(orderCode({id:'8b1f0c2e-aaaa',number:12})).toBe('№12');
  expect(orderCode('8b1f0c2e-aaaa')).toBe('—');
  expect(tripLabel(undefined,'8b1f0c2e-aaaa')).toBe('Выезд');
 });

 it('searches by part of the code and by the whole previous number',()=>{
  const job={id:'j1',number:33,code:'DLS-REQ-21/12/26-01'};
  expect(['s-req','21/12','211226','21/12/26-01','sreq2112','№33','33',' № 33'].map(q=>codeMatches('job',job,q))).toEqual([true,true,true,true,true,true,true,true]);
  expect(codeMatches('job',job,'3')).toBe(false);
  expect(codeSearchText('job',job)).toContain('DLS-REQ-21/12/26-01');
  expect(codeSearchText('job',job)).toContain('SREQ21122601');
 });

 it('loads the directory from the server function and falls back to the tables',async()=>{
  const rpc=vi.fn(async()=>({data:[{id:'t1',kind:'trip',number:25,code:'DLS-TRP-21/12/26-01'},{id:'trip:t1',kind:'gps',number:null,code:'DLS-GPS-23/12/26-01'}],error:null}));
  await loadEntityCodes({rpc,from:()=>{throw Error('tables are not read when the function answers');}});
  expect(tripCode(25)).toBe('DLS-TRP-21/12/26-01');
  expect(gpsCode(undefined,'trip:t1')).toBe('DLS-GPS-23/12/26-01');

  resetEntityCodes();
  const rows={jobs:[{id:'j1',number:1,code:'DLS-REQ-10/11/26-01'}],service_orders:[],trips:[]};
  const from=table=>({select:()=>({range:async()=>({data:rows[table],error:null})})});
  await loadEntityCodes({rpc:async()=>({data:null,error:{code:'PGRST202'}}),from});
  expect(requestLabel({number:1})).toBe('Заявка DLS-REQ-10/11/26-01');
 });

 it('uses the saved directory offline',async()=>{
  const cache={get:async()=>[{id:'o1',number:5,code:'DLS-TSK-10/11/26-02'},{id:'trip:t9',kind:'gps',code:'DLS-GPS-10/11/26-01'}],set:vi.fn()};
  await loadEntityCodes({rpc:async()=>{throw Error('offline');}},{cache});
  expect(orderCode(5)).toBe('DLS-TSK-10/11/26-02');
  expect(gpsCode(undefined,'trip:t9')).toBe('DLS-GPS-10/11/26-01');
  expect(cache.set).not.toHaveBeenCalled();
 });
});
