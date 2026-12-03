import {it,expect,vi} from 'vitest';
import {Window} from 'happy-dom';
import {mountOrderTripResults} from '../src/order-trip-results.js';

it('shows extra part purchase receipt unit_cost and total in editable rows and pre-commit review screen',async()=>{
  const win=new Window({url:'https://app.example/'});
  const doc=win.document;
  doc.body.innerHTML='<div id="host"></div>';
  const root=doc.getElementById('host');
  const workId='10000000-0000-4000-8000-000000000040';
  const tripId='10000000-0000-4000-8000-000000000050';
  const orderId='10000000-0000-4000-8000-000000000030';
  const part={id:'10000000-0000-4000-8000-000000000130',work_id:workId,title:'Кольцо уплотнительное',unit:'шт.',qty:2,unit_cost:12.75};
  const order={id:orderId,revision:1,status:'in_progress',engineer_ids:['eng1']};
  const items=[{id:workId,kind:'work',title:'Осмотр',unit:'ч',planned_qty:2,done_qty:0,transferred_qty:0}];
  const data={
    extra_parts_supported:true,
    accepted_hours:{},
    trips:[{
      id:tripId,date_from:'2026-10-05',date_to:'2026-10-05',label:'AA1234BB',status:'done',revision:1,linked:true,
      presence:{confirmed:true,base:2,used:0,available:2},
      state:'submitted',event:'ev1',submitted_revision:1,
      latest:{items:[{id:workId,qty:2,hours:2,note:'Выполнено'}],hours:2,extra_parts:[part],photos:[]},
      versions:[]
    }]
  };

  try{
    mountOrderTripResults({
      root,order,items,data,catalog:[],user:'mgr1',manager:true,mayReport:true,initialTrip:tripId,
      onWrite:vi.fn(),onReload:vi.fn(),onReturnReason:vi.fn(),onTrip:vi.fn(),onGPS:vi.fn()
    });
    const row=root.querySelector('[data-extra-part]');
    expect(row).not.toBeNull();
    expect(row.textContent).toContain('12,75 грн/ед. (чек) = 25,5 грн');

    // Update qty inline -> live receipt sum updates
    const qty=row.querySelector('[data-extra-part-qty]');
    qty.value='3';
    qty.oninput();
    expect(row.textContent).toContain('12,75 грн/ед. (чек) = 38,25 грн');

    // Open pre-commit review screen -> receipt price & summary box are clearly visible
    root.querySelector('[data-visit-review]').onclick();
    const review=root.querySelector('.order-trip-review');
    expect(review).not.toBeNull();
    expect(review.textContent).toContain('12,75 грн/ед. (чек) = 38,25 грн');
    const summary=review.querySelector('[data-extra-parts-summary]');
    expect(summary).not.toBeNull();
    expect(summary.textContent).toContain('Внеплановые запчасти по чеку');
    expect(summary.textContent).toContain('38,25 грн');
  }finally{
    await win.happyDOM.close();
  }
});
