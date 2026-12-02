// Shared navigation links and rate-limited Nominatim geocoder queue.
// Nominatim asks for <= 1 request/second and dislikes parallel calls, so
// search and reverse-geocode share a single serialized queue.

const NOMINATIM_GAP_MS = 1100;
let geoChain = Promise.resolve();
let geoLast = 0;

export function telHref(phone) {
  const t = String(phone || '').trim();
  if (!t) return '';
  const d = t.replace(/[^\d+]/g, '').replace(/(?!^)\+/g, '');
  return /\d/.test(d) ? 'tel:' + d : '';
}

export function navHref(lat, lng) {
  if (lat == null || lng == null || isNaN(+lat) || isNaN(+lng)) return '';
  return 'https://www.google.com/maps/dir/?api=1&destination=' + (+lat).toFixed(6) + ',' + (+lng).toFixed(6) + '&travelmode=driving';
}

export function geoSearch(q, limit = 5, { fetchImpl = fetch, gapMs = NOMINATIM_GAP_MS } = {}) {
  const run = async () => {
    const wait = gapMs - (Date.now() - geoLast);
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
    geoLast = Date.now();
    const url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=' + (limit || 5)
      + '&accept-language=uk,ru,en&q=' + encodeURIComponent(q);
    const r = await fetchImpl(url, { headers: { Accept: 'application/json' } });
    if (r.status === 429) throw new Error('Геокодер временно ограничил доступ (слишком часто). Подожди минуту.');
    if (!r.ok) throw new Error('Геокодер ответил ошибкой ' + r.status + '.');
    const data = await r.json();
    return Array.isArray(data) ? data : [];
  };
  geoChain = geoChain.then(run, run);
  return geoChain;
}

export function geoReverse(lat, lng, { fetchImpl = fetch, gapMs = NOMINATIM_GAP_MS } = {}) {
  const run = async () => {
    const wait = gapMs - (Date.now() - geoLast);
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
    geoLast = Date.now();
    const r = await fetchImpl(
      'https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&accept-language=uk,ru,en&lat=' + lat + '&lon=' + lng,
      { headers: { Accept: 'application/json' } }
    );
    if (!r.ok) return null;
    const d = await r.json();
    const a = d?.address || {};
    const street = [a.road || a.pedestrian || a.hamlet, a.house_number].filter(Boolean).join(', ');
    const place = a.city || a.town || a.village || a.municipality || '';
    return [street, place].filter(Boolean).join(', ') || d?.display_name || null;
  };
  geoChain = geoChain.then(run, run);
  return geoChain;
}
