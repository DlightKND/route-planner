import {readFileSync} from 'node:fs';
import {it,expect,vi} from 'vitest';
const app=readFileSync(new URL('../src/app.js',import.meta.url),'utf8');
const create=(source,ctx)=>new Function(...Object.keys(ctx),'return ('+source+');')(...Object.values(ctx));
const handler=app.slice(app.indexOf(' save:async(trip,stay,note)=>')+6,app.indexOf('\n});\nconst unassignedTracks'));
function setup({factError=null}={}){const ctx={canWriteTrip:()=>true,validatePresence:()=>{},decisionReason:()=> 'Проверено',sb:{rpc:vi.fn(async()=>({data:42,error:null}))},loadFactHours:factError?vi.fn(async()=>{throw factError;}):vi.fn(async()=>{}),notify:vi.fn()};return {...ctx,save:create(handler,ctx)};}
it('returns revision and reloads fact hours after completed-trip attendance save',async()=>{const x=setup();expect(await x.save({id:'t',status:'done',workbench_revision:39},{id:'s',status:'approved'})).toBe(42);expect(x.loadFactHours).toHaveBeenCalledWith('t');expect(x.notify).not.toHaveBeenCalled();});
it('retains the attendance revision and warns if fact hours could not be reloaded',async()=>{const x=setup({factError:new Error('timeout')});expect(await x.save({id:'t',status:'done'},{id:'s'})).toBe(42);expect(x.notify).toHaveBeenCalled();});
it('submits the selected stops in one revision-guarded trip_presence_save request',async()=>{
 const x=setup(),stays=[{id:'a',status:'approved'},{id:'b',status:'approved'}];
 await x.save({id:'trip',status:'finished',workbench_revision:17},stays,'Пакетная сверка GPS');
 expect(x.sb.rpc).toHaveBeenCalledWith('trip_presence_save',{p_trip:'trip',p_expected:17,p_stays:stays,p_reason:'Пакетная сверка GPS'});
 expect(x.sb.rpc).toHaveBeenCalledTimes(1);
});
