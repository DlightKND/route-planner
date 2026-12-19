import {describe,it,expect} from 'vitest';
import {Window} from 'happy-dom';
import {requestSituation,tripNeedsReview,taskSituation,tripSituation,applySituation,clearSituation} from '../src/fin/situation.js';

describe('finance situation',()=>{
  it('request goes gps → fact → close',()=>{
    const task=(o={})=>({closed:false,trip_fact:false,work_fact:false,...o});
    expect(requestSituation({status:'in_progress',planFact:{tasks:[],trips:[]}})).toMatchObject({title:'Подготовьте первое задание',native:true});
    const gps=requestSituation({status:'in_progress',planFact:{tasks:[task({trip_fact:true})],trips:[{status:'finished',accepted:false}]}});
    expect(gps).toMatchObject({stage:'gps',title:'Сверьте GPS по выездам заявки',action:{label:'Сверить данные GPS',tab:'trips'},secondary:{label:'К приёмке работ'}});
    expect(requestSituation({status:'in_progress',planFact:{tasks:[task({trip_fact:true})],trips:[{status:'done',accepted:true}]}}).title).toBe('Проверьте результаты заданий');
    expect(requestSituation({status:'in_progress',planFact:{tasks:[task({closed:true})],trips:[]}})).toMatchObject({title:'Закройте заявку',native:true});
    expect(requestSituation({status:'in_progress',planFact:{tasks:[task()],trips:[{status:'planned'}]}}).action.label).toBe('Открыть задания');
    expect(requestSituation({status:'done'}).title).toBe('Работы по заявке приняты');
  });
  it('uses the settlement flag even when old trip and visit states disagree',()=>{
    expect(tripNeedsReview({status:'done'},{accepted:false,presence:{confirmed:true}})).toBe(true);
    expect(tripNeedsReview({status:'finished'},{accepted:true})).toBe(false);
    expect(tripNeedsReview({status:'planned'},{accepted:false})).toBe(false);
    expect(tripNeedsReview({status:'finished'})).toBe(true);
    expect(tripNeedsReview({status:'done'})).toBe(false);
    const planFact={tasks:[{closed:true}],trips:[{trip_id:'t',status:'done',accepted:false}]};
    expect(requestSituation({status:'in_progress',planFact})).toMatchObject({stage:'gps',action:{value:'t'}});
  });
  it('task follows trips and the hours pool',()=>{
    const econ=(remainder,noFact,works=2)=>({economics:{hours:{remainder}},plan_fact:{works:Array(works).fill({}),works_without_fact:noFact}});
    expect(taskSituation({status:'in_progress',trips:[{id:'r1',status:'finished'}]})).toMatchObject({stage:'gps',action:{key:'gps',value:'r1'}});
    expect(taskSituation({status:'in_progress',trips:[{id:'r1',status:'done'}],economics:econ(3.5,1)}).title).toBe('Распределите 3\u00a0ч 30\u00a0мин присутствия по работам');
    expect(taskSituation({status:'in_progress',trips:[{id:'r1',status:'done'}],economics:econ(0,1)}).title).toBe('Заполните факт работ');
    expect(taskSituation({status:'review',trips:[{id:'r1',status:'done'}],economics:econ(0,0)})).toMatchObject({stage:'close',title:'Закройте задание'});
    expect(taskSituation({status:'assigned',trips:[{id:'r1',status:'planned'}],economics:econ(0,2)}).title).toBe('Дождитесь сверки выезда');
    expect(taskSituation({status:'draft',trips:[],economics:econ(0,2)}).title).toBe('Проверьте смету задания');
    expect(taskSituation({status:'completed'}).action.tab).toBe('plan-fact');
  });
  it('engineer sees money-free stages',()=>{
    expect(taskSituation({role:'engineer',status:'assigned',trips:[{id:'r1',number:58,status:'in_progress'}]}).title).toBe('Дождитесь возвращения выезда');
    expect(taskSituation({role:'engineer',status:'in_progress',trips:[{id:'r1',number:58,status:'finished'}]})).toMatchObject({title:'Сверьте стоянки выезда №58',action:{key:'gps',value:'r1'}});
    expect(taskSituation({role:'engineer',status:'in_progress',trips:[{id:'r1',status:'done'}]})).toMatchObject({title:'Отметьте выполненные работы',action:{label:'Отчитаться о работах',key:'fact'}});
    expect(taskSituation({role:'engineer',status:'review'}).title).toBe('Работы переданы диспетчеру');
    expect(taskSituation({role:'engineer',status:'completed'}).title).toBe('Работы приняты');
    expect(JSON.stringify(taskSituation({role:'engineer',status:'in_progress',trips:[{id:'r1',status:'done'}]}))).not.toMatch(/грн|приход|расход/i);
    expect(tripSituation({role:'engineer',status:'done',openTasks:[{id:'t1'}]})).toMatchObject({action:{label:'Отчитаться о работах',value:'t1'}});
    expect(tripSituation({role:'engineer',status:'planned'}).native).toBe(true);
  });
  it('trip keeps native start/finish and leads to the fact',()=>{
    expect(tripSituation({status:'planned'}).native).toBe(true);
    expect(tripSituation({status:'finished',number:58}).title).toBe('Сверьте стоянки выезда №58');
    expect(tripSituation({status:'done',openTasks:[{id:'t1'}]})).toMatchObject({action:{key:'fact',value:'t1'}});
    expect(tripSituation({status:'done',openTasks:[]}).title).toBe('Задания выезда закрыты');
  });
  it('renders overview and strips, hides native buttons, and clears',()=>{
    const document=new Window().document;
    document.body.innerHTML=`<div id="v"><section class="workflow-overview-state" id="st"><div><span>Текущая ситуация</span><h2>old</h2><p>old</p></div><div class="workflow-overview-actions"><button id="nat" class="workflow-overview-action">Старое</button><button data-overview-secondary>Второе</button></div></section>
      <div data-entity-panel="overview"></div><div data-entity-panel="tasks"></div><div data-entity-panel="trips"></div></div>`;
    const calls=[];
    applySituation({state:document.getElementById('st'),panes:document.getElementById('v'),native:[document.getElementById('nat')],
      situation:requestSituation({status:'in_progress',planFact:{tasks:[{trip_fact:true}],trips:[{status:'finished',accepted:false}]}}),onAction:a=>calls.push(a)});
    expect(document.querySelector('#st h2').textContent).toBe('Сверьте GPS по выездам заявки');
    expect(document.getElementById('nat').hidden).toBe(true);
    expect(document.querySelector('[data-overview-secondary]')).toBeNull();
    expect(document.querySelectorAll('[data-fin-situation-strip]').length).toBe(2);
    const tripsStrip=document.querySelector('[data-fin-situation-strip="trips"]');
    expect(tripsStrip.textContent).toContain('К приёмке работ');
    document.querySelector('[data-fin-situation-strip="tasks"] button').click();
    expect(calls[0]).toMatchObject({key:'gps',tab:'trips'});
    clearSituation(document.getElementById('v'));
    expect(document.querySelectorAll('[data-fin-situation-strip]').length).toBe(0);
    expect(document.getElementById('st').dataset.finSituation).toBeUndefined();
  });
});

it('prioritizes settlement and closure records over imported statuses',()=>{
  const trips=[{trip_id:'t',status:'done',accepted:false}];
  const economics={closed:false,plan_fact:{trips}};
  expect(requestSituation({status:'done',planFact:{tasks:[{closed:false}],trips}}).stage).toBe('gps');
  expect(tripSituation({status:'done',accepted:false,openTasks:[{id:'a'}]}).stage).toBe('gps');
  expect(taskSituation({status:'completed',economics,trips:[{id:'t',status:'done'}]}).stage).toBe('gps');
  expect(taskSituation({status:'completed',economics:{closed:false,is_depot:true,depot_accepted:false}}).stage).toBe('fact');
  expect(tripSituation({status:'done',accepted:true,role:'engineer',openTasks:[{id:'a'}]}).action.label).toBe('Посмотреть факт');
});
