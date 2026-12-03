// On-demand CDN loader for heavy geometry libraries with SRI integrity & retry on failure.
// Extracted from src/app.js during Phase 5 Wave 3 modularization.

const LIBS = {
  turf: {
    src: 'https://unpkg.com/@turf/turf@6.5.0/turf.min.js',
    integrity: 'sha384-82q0nm29xZzIo5BMtDYnh2/NxeO6FoaK1S/0nF84w3cEsqbBfun3JdMyDVYWfVY5',
    global: 'turf',
    label: 'библиотеку геометрии (turf)'
  }
};

const pending = {};

export function loadLib(key) {
  const c = LIBS[key];
  if (window[c.global]) return Promise.resolve(window[c.global]);
  if (pending[key]) return pending[key];
  pending[key] = new Promise((resolve, reject) => {
    const el = document.createElement('script');
    el.src = c.src;
    el.integrity = c.integrity;
    el.crossOrigin = 'anonymous';
    el.referrerPolicy = 'no-referrer';
    el.onload = () => {
      if (window[c.global]) resolve(window[c.global]);
      else {
        pending[key] = null;
        reject(new Error(c.label + ': файл получен, но объект не появился'));
      }
    };
    el.onerror = () => {
      pending[key] = null;
      reject(new Error('Не удалось загрузить ' + c.label + '. Проверь соединение и повтори.'));
    };
    document.head.appendChild(el);
  });
  return pending[key];
}

export const ensureTurf = () => loadLib('turf');
