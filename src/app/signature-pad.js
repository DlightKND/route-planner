// Customer signature canvas modal & photo upload helper.
// Extracted from src/app.js during Phase 5 modularization.

export const SIGNATURE_CANCELLED = Symbol('signature-cancelled');

export function createSignaturePad(ctx) {
  let signCtx = null;
  let signDrawing = false;
  let signDirty = false;
  let signResolve = null;

  const $ = ctx.$;

  function setup() {
    const cv = $('signPad');
    if (!cv) return null;
    const r = cv.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = Math.max(320, Math.round(r.width * dpr));
    cv.height = Math.max(160, Math.round(r.height * dpr));
    const canvasCtx = cv.getContext('2d');
    canvasCtx.fillStyle = '#fff';
    canvasCtx.fillRect(0, 0, cv.width, cv.height);
    canvasCtx.strokeStyle = '#111';
    canvasCtx.lineWidth = Math.max(2, 2 * dpr);
    canvasCtx.lineCap = 'round';
    canvasCtx.lineJoin = 'round';
    signCtx = canvasCtx;
    signDirty = false;
    return canvasCtx;
  }

  function point(e) {
    const cv = $('signPad');
    const r = cv.getBoundingClientRect();
    return {
      x: (e.clientX - r.left) * (cv.width / r.width),
      y: (e.clientY - r.top) * (cv.height / r.height)
    };
  }

  function done(blob) {
    $('signOverlay').classList.remove('on');
    const r = signResolve;
    signResolve = null;
    if (r) r(blob);
  }

  function bind() {
    const cv = $('signPad');
    if (!cv) return;
    cv.addEventListener('pointerdown', e => {
      if (!signCtx) return;
      cv.setPointerCapture(e.pointerId);
      signDrawing = true;
      signDirty = true;
      $('signErr').textContent = '';
      const p = point(e);
      signCtx.beginPath();
      signCtx.moveTo(p.x, p.y);
      e.preventDefault();
    });
    cv.addEventListener('pointermove', e => {
      if (!signDrawing || !signCtx) return;
      const p = point(e);
      signCtx.lineTo(p.x, p.y);
      signCtx.stroke();
      e.preventDefault();
    });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(ev => {
      cv.addEventListener(ev, () => { signDrawing = false; });
    });
    if ($('signClear')) $('signClear').onclick = () => setup();
    if ($('signSkip')) $('signSkip').onclick = () => done(null);
    if ($('signCancel')) $('signCancel').onclick = () => done(SIGNATURE_CANCELLED);
    if ($('signOk')) {
      $('signOk').onclick = () => {
        if (!signDirty) {
          $('signErr').textContent = 'Поле пустое. Распишитесь или выберите «Без подписи».';
          return;
        }
        $('signPad').toBlob(b => done(b), 'image/jpeg', 0.85);
      };
    }
  }

  function ask(clientName) {
    return new Promise(res => {
      if (!$('signOverlay')) {
        res(null);
        return;
      }
      $('signErr').textContent = '';
      $('signWho').textContent = clientName ? 'Заказчик: ' + clientName : 'Распишитесь в поле ниже';
      $('signOverlay').classList.add('on');
      setTimeout(setup, 30);
      signResolve = res;
    });
  }

  async function save(blob) {
    const jobId = ctx.jobEditId();
    if (!blob || !jobId) return;
    const name = 'sign-' + Date.now() + '.jpg';
    try {
      const path = 'jobs/' + jobId + '/' + name;
      const up = await ctx.db().storage.from('job-photos').upload(path, blob, { contentType: 'image/jpeg' });
      if (up.error) throw up.error;
      const { error } = await ctx.db().from('job_photos').insert({ job_id: jobId, path, kind: 'signature' });
      if (error) {
        try { await ctx.db().storage.from('job-photos').remove([path]); } catch (e) { console.warn('signature rollback remove:', e); }
        throw error;
      }
      await ctx.loadJobPhotos();
    } catch (e) {
      if (ctx.isNetErr(e)) {
        await ctx.qPush('photo', { jobId, kind: 'signature', blob, name });
        await ctx.loadJobPhotos();
        return;
      }
      ctx.notify('Подпись не сохранилась: ' + ((e && e.message) || e), 'err');
    }
  }

  return { bind, ask, done, save };
}
