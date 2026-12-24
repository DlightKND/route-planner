// Only the declared numeric fields, flags and ISO dates cross the boundary.
const n = value => {
  if (!Number.isFinite(value) || Math.abs(value)>1e12) throw Error();
  return value;
};
const flag = value => {
  if (typeof value!=='boolean') throw Error();
  return value;
};
const date = value => {
  if(typeof value!=='string'||new Date(value).toISOString().slice(0,10)!==value)throw Error();
  return value;
};
const vector = size => value => {
  if(!Array.isArray(value)||value.length!==size)throw Error();
  return value.map(v=>v==null?null:n(v));
};
const pair=vector(2), rates=vector(3), values=vector(4);
const field={distancePerNorm:n,averageTripKm:n,speed:n,motionTrips:n,motionKm:n,motionHours:n,fieldNorm:n};
const operations={
  workDays:n,vehicleRoadPlan:n,vehicleStopped:n,routeHours:n,gapHours:n,
  warrantyNorm:pair,warrantyPresence:pair,warrantyRoad:pair,warrantyKm:pair,warrantyOvertime:n,
  days:[{date,plan:n,fact:n,fund:n,pending:n,warrantyPlan:n,warrantyFact:n,overtime:pair,aboveFund:pair,office:pair}],
  engineers:[{engineer:n,fund:n,field:pair,nonField:pair,office:pair,days:[{date,shift:n,field:pair,nonField:pair,road:pair,office:pair}]}],
  tasks:[{task:n,requestRef:n,closed:flag,norm:pair,warrantyNorm:pair}],
  trips:[{tripRef:n,date,accepted:flag,km:pair,presence:pair,duration:pair,roadPersonHours:pair,warrantyShare:n}]
};
const unit=v=>['шт','шт.','кг','г','м','м²','м³','л','компл.','уп.','од.','ч','год','мм'].includes(v)?v:null;
const tree={
  tasks:[{task:n,requestRef:n,closed:flag,canAccept:flag,work:values,materials:values,detailMissing:flag,
    adjustment:pair,remainder:n,works:[{norm:n,hours:pair,crew:pair,values,
      materials:[{unit,quantity:pair,values}]}]}],
  trips:[{tripRef:n,date,accepted:flag,needsGpsReview:flag,detailMissing:flag,km:pair,days:pair,nights:pair,crew:pair,
    costRates:rates,factRates:rates,articles:[values],
    parts:[{task:n,requestRef:n,values}],
    circles:[{task:n,ordinal:n,warranty:flag,km:n,hours:n,crew:n,days:n,nights:n,
      shareKmPct:n,shareDurationPct:n,allocatedKm:pair,rates,values,articles:[values]}]}]
};
function pick(value,schema){
  if(value==null)return null;
  if(typeof schema==='function')return schema(value);
  if(Array.isArray(schema)){
    if(!Array.isArray(value))throw Error();
    return value.map(row=>pick(row,schema[0]));
  }
  if(typeof value!=='object'||Array.isArray(value))throw Error();
  return Object.fromEntries(Object.entries(schema).filter(([key])=>Object.hasOwn(value,key))
    .map(([key,rule])=>[key,pick(value[key],rule)]));
}
export const cleanOperations=value=>pick(value,operations);
export const cleanField=value=>pick(value,field);
export const cleanTree=value=>pick(value,tree);
