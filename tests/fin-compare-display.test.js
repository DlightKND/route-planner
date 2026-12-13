import {afterEach,describe,it,expect,vi} from 'vitest';
import {compareMode,setCompareMode,stat,statTable} from '../src/fin/plan-fact-ui.js';

describe('v17 plan/fact comparison',()=>{
  afterEach(()=>vi.unstubAllGlobals());

  it('uses the compact breakpoint and remembers each workspace separately',()=>{
    const modes=new Map();
    vi.stubGlobal('localStorage',{getItem:key=>modes.get(key),setItem:(key,value)=>modes.set(key,value)});
    vi.stubGlobal('matchMedia',query=>({matches:query==='(max-width: 760px)'}));
    expect(compareMode('task')).toBe('tables');
    setCompareMode('charts','task');
    expect(compareMode('task')).toBe('charts');
    expect(compareMode('trip')).toBe('tables');
    setCompareMode('tables','trip');
    vi.stubGlobal('matchMedia',()=>({matches:false}));
    expect(compareMode('trip')).toBe('tables');
    expect(compareMode('request')).toBe('charts');
  });

  it('keeps counts whole and currency to two decimals',()=>{
    const html=statTable('Выезд',[{rows:[stat('Дни','дн.',3,2),stat('Ночи','ноч.',2,0),stat('Приход','грн',12,9)]}]);
    expect(html).toContain('<td>3</td>');
    expect(html).toContain('<td class="fin-pf-stat-fact">0</td>');
    expect(html).toContain('<td>12,00</td>');
  });
});
