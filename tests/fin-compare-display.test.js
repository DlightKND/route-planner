import {branchState,isOpen} from '../src/ui/branch-state.js';
import {describe,it,expect} from 'vitest';
import {stat,statTable} from '../src/fin/plan-fact-ui.js';
import {treeAction} from '../src/fin/plan-fact-controller.js';

describe('v3.2 plan/fact comparison',()=>{
  it('switches the measure without discarding the current branch',()=>{
    const initial={metric:0,branches:branchState()};
    const keys=['branch:a','group:jobs:a','entry:a:jobs:work-id','branch:b','circle:tr-ip:ta-sk'];
    const opened=keys.reduce(treeAction,initial);
    expect(keys.every(key=>isOpen(opened.branches,key))).toBe(true);
    expect(treeAction(opened,'metric:2')).toEqual({...opened,metric:2});
    const all=treeAction(initial,'all');
    const oneClosed=treeAction(all,'branch:a');
    expect(isOpen(oneClosed.branches,'branch:a')).toBe(false);
    expect(isOpen(oneClosed.branches,'branch:later')).toBe(true);
    expect(isOpen(oneClosed.branches,'entry:a:jobs:work-id')).toBe(true);
    expect(treeAction(oneClosed,'reset')).toEqual({...initial,hunt:false});
  });
  it('keeps counts whole and currency to two decimals',()=>{
    const html=statTable('Выезд',[{rows:[stat('Дни','дн.',3,2),stat('Ночи','ноч.',2,0),stat('Приход','грн',12,9)]}]);
    expect(html).toContain('<td>3</td>');
    expect(html).toContain('<td class="fin-pf-stat-fact">0</td>');
    expect(html).toContain('<td>12,00</td>');
  });
});
