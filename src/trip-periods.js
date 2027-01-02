// Project the return timestamp onto a read model only. GPS reconstruction
// and source validation still need the complete recording window.
export function tripWithPeriod(trip, period) {
  return period?.returned_at ? {...trip, period, finished_at:period.returned_at} : trip;
}

export function recordedTrip(trip) {
  if (!trip.period) return trip;
  const {period,...raw} = trip;
  return {...raw, finished_at:period.recorded_at};
}

export async function readTripPeriods(db, trips) {
  const ids = trips.filter(t=>t.finished_at && ['finished','done'].includes(t.status)).map(t=>t.id);
  if (!ids.length || !db.rpc) return {};
  const batches = [];
  for (let start=0; start<ids.length; start+=100) {
    batches.push(db.rpc('trip_effective_periods',{p_trips:ids.slice(start,start+100)}));
  }
  const periods = {};
  for (const {data,error} of await Promise.all(batches)) {
    if (['PGRST202','42883'].includes(error?.code)) return {};
    if (error) throw error;
    Object.assign(periods,data);
  }
  return periods;
}
