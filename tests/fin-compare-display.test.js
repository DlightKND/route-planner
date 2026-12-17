import {describe,it,expect} from 'vitest';
import {stat,statTable} from '../src/fin/plan-fact-ui.js';
import {treeAction} from '../src/fin/plan-fact-controller.js';

describe('v3.2 plan/fact comparison',()=>{
  it('switches the measure without discarding the current branch',()=>{
    const initial={branch:'a-b-c',group:'jobs',entry:0,metric:0,expanded:['articles']};
    expect(treeAction(initial,'metric:2')).toEqual({...initial,metric:2});
    expect(treeAction(initial,'circle:tr-ip:ta-sk')).toMatchObject({branch:null,group:null,entry:null,circle:'tr-ip:ta-sk'});
    expect(treeAction(initial,'reset')).toMatchObject({branch:null,group:null,entry:null,expanded:[]});
  });
  it('keeps counts whole and currency to two decimals',()=>{
    const html=statTable('Выезд',[{rows:[stat('Дни','дн.',3,2),stat('Ночи','ноч.',2,0),stat('Приход','грн',12,9)]}]);
    expect(html).toContain('<td>3</td>');
    expect(html).toContain('<td class="fin-pf-stat-fact">0</td>');
    expect(html).toContain('<td>12,00</td>');
  });
});
