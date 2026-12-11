import {afterEach,describe,expect,it} from 'vitest';
import {Window} from 'happy-dom';
import {mountEntityActivity,placeActivity} from '../src/entity-activity.js';
import {finWindow} from '../src/fin/format.js';

const windows=[];
afterEach(async()=>{await Promise.all(windows.splice(0).map(w=>w.happyDOM.close()));});

function fakeDb(tables){
  const q=(name)=>{let rows=[...(tables[name]||[])];const api={
    select:()=>api,eq:(k,v)=>{rows=rows.filter(r=>r[k]===v);return api;},order:()=>api,limit:()=>api,not:()=>api,in:()=>api,
    then:(res,rej)=>Promise.resolve({data:rows,error:null}).then(res,rej)};return api;};
  return {from:q,rpc:async()=>({data:null,error:null})};
}

describe('activity on every tab with related filters',()=>{
  it('moves the feed to the active tab and back home on overview',()=>{
    const win=new Window();windows.push(win);const d=win.document;
    d.body.innerHTML='<div data-entity-panel="overview"><p id="a"></p><section id="feed"></section><p id="b"></p></div><div data-entity-panel="tasks"><p></p></div>';
    const feed=d.getElementById('feed'),tasks=d.querySelector('[data-entity-panel="tasks"]');
    placeActivity(feed,tasks);
    expect(tasks.lastElementChild).toBe(feed);
    placeActivity(feed,d.querySelector('[data-entity-panel="overview"]'));
    expect(d.getElementById('a').nextElementSibling).toBe(feed);
  });
  it('merges related comments and filters them',async()=>{
    const win=new Window();windows.push(win);const d=win.document;
    Object.defineProperty(win,'sessionStorage',{value:{getItem:()=>null,setItem:()=>{},removeItem:()=>{}}});
    d.body.innerHTML='<div id="root"></div>';
    const db=fakeDb({
      job_comments:[{id:'c1',job_id:'j1',author_id:null,created_at:'2026-10-01T10:00:00Z',body:'Своя заметка'}],
      service_order_comments:[{id:'c2',order_id:'o1',author_id:null,created_at:'2026-10-02T10:00:00Z',body:'По заданию'}],
      trip_comments:[{id:'c3',trip_id:'t1',author_id:null,created_at:'2026-10-03T10:00:00Z',body:'По выезду'}]
    });
    const root=d.getElementById('root');
    mountEntityActivity({root,db,entity:'job',id:'j1',userId:()=>'u1',label:'Заявка №101',
      related:[{entity:'order',id:'o1',label:'Задание №7'},{entity:'trip',id:'t1',label:'Выезд №58'}]});
    await new Promise(r=>setTimeout(r,20));
    const chips=[...root.querySelectorAll('[data-activity-filter]')].map(b=>b.textContent);
    expect(chips).toEqual(['Все связанные','Заявка №101','Задание №7','Выезд №58']);
    expect(root.querySelector('.entity-activity-feed').textContent).toContain('По выезду');
    root.querySelector('[data-activity-filter="self"]').click();
    expect(root.querySelector('.entity-activity-feed').textContent).not.toContain('По заданию');
    expect(root.querySelector('.entity-activity-feed').textContent).toContain('Своя заметка');
    root.querySelector('[data-activity-filter="order:o1"]').click();
    expect(root.querySelector('.entity-activity-feed').textContent).toContain('По заданию');
    expect(root.querySelector('.activity-origin').textContent).toBe('Задание №7');
  });
  it('formats circle windows without raw ISO',()=>{
    expect(finWindow('2026-10-05T07:00','2026-10-05T13:05')).toBe('05.10 07:00 → 13:05');
    expect(finWindow('2026-10-05T07:00','2026-10-06T09:00')).toBe('05.10 07:00 → 06.10 09:00');
    expect(finWindow(null,null)).toBe('—');
  });
});
