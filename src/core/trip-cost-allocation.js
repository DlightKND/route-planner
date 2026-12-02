const round=(value,places=2)=>Math.round((Number(value)||0)*10**places)/10**places;
const finite=value=>value!=null&&Number.isFinite(+value);

function taskShares(stay,linkedOrderIds){
  const source=Array.isArray(stay.task_allocations)
    ? stay.task_allocations
    : stay.service_order_id?[{order_id:stay.service_order_id,share:1}]:[];
  const rows=source.filter(x=>finite(x.share)&&+x.share>0);
  const sum=rows.reduce((n,x)=>n+(+x.share),0);
  if(sum>1.000001)throw new Error('Доли заданий для стоянки превышают 100%.');
  if(rows.some(x=>!linkedOrderIds.has(x.order_id)))throw new Error('Стоянка связана с заданием вне этого выезда.');
  return rows.map(x=>({order_id:x.order_id,share:+x.share}));
}

function segmentTarget(segment,stays){
  const a=Date.parse(segment.fromTs),b=Date.parse(segment.toTs);
  if(!Number.isFinite(a)||!Number.isFinite(b)){
    if(String(segment.why||'').includes('возвращение на финиш'))return stays.at(-1)||null;
    return null;
  }
  const mid=a+(b-a)/2;
  const active=stays.find(s=>mid>=s.from&&mid<=s.to);
  if(active)return active;
  const next=stays.find(s=>s.from>=b);
  if(next)return next;
  const last=stays.at(-1);
  return last&&a>=last.to?last:null;
}

function resolveRequestOrderShares(requestId,knownStays,linked,orderJobById){
  const matchingStays=knownStays.filter(s=>s.job_id===requestId&&s.task_allocations.length);
  if(matchingStays.length){
    const weights=new Map();
    let totalWeight=0;
    for(const stay of matchingStays){
      const stayWeight=Math.max(1,Number(stay.minutes_mgr)||1);
      for(const alloc of stay.task_allocations){
        weights.set(alloc.order_id,(weights.get(alloc.order_id)||0)+alloc.share*stayWeight);
      }
      totalWeight+=stayWeight;
    }
    if(totalWeight>0){
      return [...weights.entries()].map(([order_id,w])=>({order_id,share:Math.min(1,w/totalWeight)}));
    }
  }
  const matchedOrders=[];
  if(orderJobById){
    const entries=orderJobById instanceof Map?[...orderJobById.entries()]:Object.entries(orderJobById);
    for(const [orderId,jobId] of entries){
      if(jobId===requestId&&linked.has(orderId))matchedOrders.push(orderId);
    }
  }
  if(matchedOrders.length){
    const share=1/matchedOrders.length;
    return matchedOrders.map(order_id=>({order_id,share}));
  }
  return [];
}

// Builds a reviewable allocation from confirmed source facts. When journal
// roadModel.sections are available (Variant A), distance allocations follow
// the saved road sections (splits, shares, and section cost rates); otherwise
// track sections without reliable geometry, missing stops, and unmatched
// odometer distance remain visible as unallocated rows.
export function calculateTripCostAllocation({trip,track,stays=[],taskOrderIds=[],roadModel=null,orderJobById=null}){
  if(!trip||trip.status!=='done')throw new Error('Распределение доступно после подтверждения выезда.');
  if(!finite(trip.fact_km)||+trip.fact_km<0)throw new Error('Для распределения нужен подтверждённый факт-пробег.');
  const snapshot=trip.econ_snapshot||{},tariffs=trip.tariffs_snapshot||{},costs=tariffs.costs||{};
  if(snapshot.cost_basis!=='fact')throw new Error('В снимке выезда ещё нет подтверждённого факта себестоимости.');
  const linked=new Set(taskOrderIds),rows=[],knownStays=[];
  for(const stay of stays){
    if(stay.status!=='approved'||!stay.stay_from||!stay.stay_to
       ||!['snapshot','manager'].includes(stay.crew_source))continue;
    const shares=taskShares(stay,linked),from=Date.parse(stay.stay_from),to=Date.parse(stay.stay_to);
    knownStays.push({...stay,from,to,task_allocations:shares});
  }
  knownStays.sort((a,b)=>a.from-b.from);

  const factKm=+trip.fact_km,kmRate=finite(costs.km)?+costs.km:0;
  let kmTotal=round(snapshot.cKm);
  let reliableKm=0,allocatedKm=0,allocatedDistanceCost=0,knownUnallocatedKm=0,knownUnallocatedCost=0,unknownSegments=0,costResidual=0;
  const roadSections=Array.isArray(roadModel?.sections)?roadModel.sections.filter(s=>(+(s.km??s.measured_km)||0)>0):[];
  const useRoadModel=roadSections.length>0;

  if(useRoadModel){
    const sectionsKm=roadSections.reduce((n,s)=>n+(+(s.km??s.measured_km)||0),0);
    reliableKm=sectionsKm;
    const scale=sectionsKm>factKm&&sectionsKm>0?factKm/sectionsKm:1;
    const hasCustomRate=roadSections.some(s=>finite(s.rates?.cost)&&Math.abs(+s.rates.cost-kmRate)>0.001);
    if(!hasCustomRate&&Math.abs(kmTotal-round(factKm*kmRate))>0.05){
      throw new Error('Себестоимость пробега не совпадает со снимком тарифа. Пересчитай экономику выезда.');
    }
    for(let index=0;index<roadSections.length;index++){
      const section=roadSections[index];
      const sectionRawKm=+(section.km??section.measured_km)||0;
      const sectionRate=finite(section.rates?.cost)?+section.rates.cost:kmRate;
      const shareEntries=Object.entries(section.shares||{}).filter(([,km])=>finite(km)&&+km>0);
      let assignedRawKm=0;
      for(const [reqId,rawKm] of shareEntries){
        const shareKm=(+rawKm)*scale;
        const orderShares=resolveRequestOrderShares(reqId,knownStays,linked,orderJobById);
        if(!orderShares.length){
          unknownSegments++;
          const quantity=round(shareKm,3),amount=round(quantity*sectionRate);
          assignedRawKm+=+rawKm;knownUnallocatedKm+=quantity;knownUnallocatedCost+=amount;
          rows.push({cost_type:'distance_unallocated',service_order_id:null,track_segment_index:index,
            quantity,unit_rate:sectionRate,amount,
            basis:'заявка участка дороги не связана с заданием выезда',
            source_ref:'journal_road_section:'+section.id});
          continue;
        }
        let assignedPart=0;
        for(const x of orderShares){
          const quantity=round(shareKm*x.share,3),amount=round(quantity*sectionRate);
          assignedPart+=x.share;allocatedKm+=quantity;allocatedDistanceCost+=amount;
          rows.push({cost_type:'distance',service_order_id:x.order_id,track_segment_index:index,
            quantity,unit_rate:sectionRate,amount,
            basis:section.title||'участок дороги из GPS-журнала',
            source_ref:'journal_road_section:'+section.id});
        }
        assignedRawKm+=+rawKm;
        const unassignedPartKm=shareKm*Math.max(0,1-assignedPart);
        if(unassignedPartKm>0.0001){
          const quantity=round(unassignedPartKm,3),amount=round(quantity*sectionRate);
          knownUnallocatedKm+=quantity;knownUnallocatedCost+=amount;
          rows.push({cost_type:'distance_unallocated',service_order_id:null,track_segment_index:index,
            quantity,unit_rate:sectionRate,amount,
            basis:'часть доли задания на участке не назначена',
            source_ref:'journal_road_section:'+section.id});
        }
      }
      const sectionResidualKm=Math.max(0,sectionRawKm-assignedRawKm)*scale;
      if(sectionResidualKm>0.0001){
        unknownSegments++;
        const quantity=round(sectionResidualKm,3),amount=round(quantity*sectionRate);
        knownUnallocatedKm+=quantity;knownUnallocatedCost+=amount;
        rows.push({cost_type:'distance_unallocated',service_order_id:null,track_segment_index:index,
          quantity,unit_rate:sectionRate,amount,
          basis:'участок дороги без выбранной заявки',
          source_ref:'journal_road_section:'+section.id});
      }
    }
    const kmResidual=round(factKm-allocatedKm-knownUnallocatedKm,3);
    if(kmResidual>0.0001){
      const residualAmount=round(kmResidual*kmRate);
      rows.push({cost_type:'distance_unallocated',service_order_id:null,track_segment_index:null,
        quantity:kmResidual,unit_rate:kmRate,amount:residualAmount,
        basis:sectionsKm>factKm?'GPS-пробег участков превышает подтверждённый одометр':'пробег вне участков дороги GPS-журнала',
        source_ref:'odometer_reconciliation'});
      knownUnallocatedKm+=kmResidual;knownUnallocatedCost+=residualAmount;
    }
    if(hasCustomRate){
      kmTotal=round(allocatedDistanceCost+knownUnallocatedCost);
      costResidual=0;
    }else{
      costResidual=round(kmTotal-allocatedDistanceCost-knownUnallocatedCost);
      if(Math.abs(costResidual)>0.05)throw new Error('Строки пробега не сходятся со снимком себестоимости выезда.');
      if(Math.abs(costResidual)>=0.01){
        rows.push({cost_type:'distance_unallocated',service_order_id:null,track_segment_index:null,
          quantity:0,unit_rate:0,amount:costResidual,basis:'Округление строк до копеек',source_ref:'rounding_reconciliation'});
      }
    }
  }else{
    const measured=Array.isArray(track?.segments)?track.segments:[];
    const positive=measured.map((segment,index)=>({segment,index,km:+segment.km||0})).filter(x=>x.km>0);
    const reliable=positive.filter(x=>['road','track'].includes(x.segment.kind));
    const unreliable=positive.filter(x=>!['road','track'].includes(x.segment.kind));
    reliableKm=reliable.reduce((n,x)=>n+x.km,0);
    const scale=reliableKm>factKm&&reliableKm>0?factKm/reliableKm:1;
    if(Math.abs(kmTotal-round(factKm*kmRate))>0.05)throw new Error('Себестоимость пробега не совпадает со снимком тарифа. Пересчитай экономику выезда.');
    for(const item of reliable){
      const target=segmentTarget(item.segment,knownStays);
      const shares=target?target.task_allocations:[];
      const usedKm=item.km*scale;
      if(!shares.length)unknownSegments++;
      let assignedShare=0;
      if(shares.length){
        for(const x of shares){
          const quantity=round(usedKm*x.share,3),amount=round(quantity*kmRate);
          assignedShare+=x.share;allocatedKm+=quantity;allocatedDistanceCost+=amount;
          rows.push({cost_type:'distance',service_order_id:x.order_id,track_segment_index:item.index,
            quantity,unit_rate:kmRate,amount,basis:x.share<1?'подтверждённая доля задания на остановке':'участок до обслуживаемой точки',
            source_ref:item.segment.why||item.segment.kind});
        }
      }
      const residualKm=usedKm*(1-assignedShare);
      const residualAmount=round(residualKm*kmRate);
      if(residualKm>0){
        knownUnallocatedKm+=residualKm;knownUnallocatedCost+=residualAmount;
        rows.push({cost_type:'distance_unallocated',service_order_id:null,track_segment_index:item.index,
          quantity:round(residualKm,3),unit_rate:kmRate,amount:residualAmount,
          basis:!target?'не найдена подтверждённая остановка':'часть доли не назначена',
          source_ref:item.segment.why||item.segment.kind});
      }
    }
    const kmResidual=round(factKm-allocatedKm-knownUnallocatedKm,3);
    if(kmResidual>0.0001){
      rows.push({cost_type:'distance_unallocated',service_order_id:null,track_segment_index:null,
        quantity:kmResidual,unit_rate:kmRate,amount:round(kmResidual*kmRate),
        basis:reliableKm>factKm?'GPS-пробег превышает подтверждённый одометр; часть одометра без надёжного участка':'нет надёжного участка трека для остатка одометра',
        source_ref:'odometer_reconciliation'});
      knownUnallocatedKm+=kmResidual;knownUnallocatedCost+=round(kmResidual*kmRate);
    }
    costResidual=round(kmTotal-allocatedDistanceCost-knownUnallocatedCost);
    if(Math.abs(costResidual)>0.05)throw new Error('Строки пробега не сходятся со снимком себестоимости выезда.');
    if(Math.abs(costResidual)>=0.01){
      rows.push({cost_type:'distance_unallocated',service_order_id:null,track_segment_index:null,
        quantity:0,unit_rate:0,amount:costResidual,basis:'Округление строк до копеек',source_ref:'rounding_reconciliation'});
    }
    unknownSegments+=unreliable.length;
  }

  const hourRate=finite(costs.hour)?+costs.hour:0;
  const laborFactKnown=snapshot.presence_basis==='person_hours_v1';
  const laborHours=laborFactKnown?knownStays.reduce((sum,stay)=>
    sum+(stay.minutes_mgr!=null&&Array.isArray(stay.crew_ids)?(+stay.minutes_mgr/60)*new Set(stay.crew_ids.filter(Boolean)).size:0),0):0;
  const laborTotal=round(laborHours*hourRate);
  let laborAllocated=0,laborKnownUnallocated=0;
  if(laborFactKnown){
    for(const stay of knownStays){
      if(stay.minutes_mgr==null||!Array.isArray(stay.crew_ids)||!stay.crew_ids.length)continue;
      const hours=(+stay.minutes_mgr/60)*new Set(stay.crew_ids.filter(Boolean)).size;
      let assigned=0;
      for(const x of stay.task_allocations){
        const quantity=round(hours*x.share,4),amount=round(quantity*hourRate);assigned+=x.share;laborAllocated+=amount;
        rows.push({cost_type:'labor',service_order_id:x.order_id,stay_id:stay.id,quantity,unit_rate:hourRate,amount,
          basis:'подтверждённые человеко-часы × доля задания',source_ref:'approved_stay'});
      }
      if(assigned<1){const amount=round(hours*(1-assigned)*hourRate);laborKnownUnallocated+=amount;rows.push({cost_type:'labor_unallocated',service_order_id:null,stay_id:stay.id,quantity:round(hours*(1-assigned),4),
        unit_rate:hourRate,amount,basis:'не вся доля человеко-часов назначена заданию',source_ref:'approved_stay'});}
    }
  }
  const laborResidual=round(laborTotal-laborAllocated-laborKnownUnallocated);
  if(Math.abs(laborResidual)>=0.01)rows.push({cost_type:'labor_unallocated',service_order_id:null,stay_id:null,
    quantity:hourRate?round(laborResidual/hourRate,4):0,unit_rate:hourRate,amount:laborResidual,
    basis:laborFactKnown?'часы без однозначной связи с заданием':'факт человеко-часов не подтверждён',source_ref:'approved_stay'});
  else if(laborResidual!==0)rows.push({cost_type:'labor_unallocated',service_order_id:null,stay_id:null,
    quantity:0,unit_rate:0,amount:laborResidual,basis:'Округление строк до копеек',source_ref:'rounding_reconciliation'});

  const fixed=[['per_diem',snapshot.cDay,'суточные не распределяются по километрам'],['overnight',snapshot.cNight,'ночлег требует отдельного правила']];
  for(const [cost_type,value,basis] of fixed){if(round(value)!==0)rows.push({cost_type,service_order_id:null,quantity:1,unit_rate:round(value),amount:round(value),basis,source_ref:'trip_economics_snapshot'});}
  const costComputed=round(snapshot.costComputed),costTotal=round(snapshot.cost);
  const adjustment=finite(trip.overrides?.cost)&&trip.overrides.cost!==''?round(costTotal-costComputed):0;
  if(adjustment!==0)rows.push({cost_type:'manual_adjustment',service_order_id:null,quantity:1,unit_rate:adjustment,amount:adjustment,
    basis:trip.overrides?.cost_reason||'старое ручное переопределение без указанного основания',source_ref:'cost_override'});

  const components={
    distance:{total:kmTotal,assigned:round(allocatedDistanceCost),unallocated:round(knownUnallocatedCost+costResidual)},
    labor:{total:laborTotal,assigned:round(laborAllocated),unallocated:round(laborKnownUnallocated+laborResidual)},
    fixed:{total:round((+snapshot.cDay||0)+(+snapshot.cNight||0)),assigned:0,unallocated:round((+snapshot.cDay||0)+(+snapshot.cNight||0))},
    manual_adjustment:{total:adjustment,assigned:0,unallocated:adjustment}
  };
  for(const [name,part] of Object.entries(components))if(Math.abs(round(part.assigned+part.unallocated-part.total))>0.01)throw new Error(`Не сходится инвариант себестоимости: ${name}.`);
  return {rows,components,diagnostics:{fact_km:factKm,reliable_track_km:round(reliableKm,3),gps_variance_km:round(factKm-reliableKm,3),
    unknown_segments:unknownSegments,stays_used:knownStays.length,source_track_at:track?.at||null,
    source_revision:trip.workbench_revision??null,road_model_used:useRoadModel},confirmed_total:round(Object.values(components).reduce((n,x)=>n+x.total,0))};
}
