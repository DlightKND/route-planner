// Ratios of measured amounts, including the known portion of incomplete periods.
export function ratios(s){
 const share=(a,b)=>a!=null&&b>0?Math.round(a/b*1000)/10:null;
 const f=s.finance;
 const delta=k=>f?.complete===true&&f.fact?.[k]!=null&&f.plan?.[k]!=null
  ?Math.round((f.fact[k]-f.plan[k])*100)/100:null;
 const revenue=delta('revenue'),cost=delta('cost');
 const gain=revenue!=null&&cost!=null?Math.round((revenue-cost)*100)/100:null;
 const base=gain!=null?f.plan.revenue-f.plan.cost:null;
 return {loadPct:share(s.load.fact,s.fund),overtimePct:share(s.overtime.fact,s.load.fact),
  travelPct:share(s.road.fact,s.load.fact),netChangePct:share(gain,base),
  revenueContributionPct:share(revenue,gain),costContributionPct:share(cost==null?null:-cost,gain)};
}
