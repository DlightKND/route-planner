// Job photo compression, offline queue upload, signed preview & lightbox UI.
// Extracted from src/app.js during Phase 5 Wave 3 modularization.

const PH_MAX = 1600;
const PH_Q = 0.8;
const PH_TARGET = 600 * 1024;

export const PH_LABEL = { before: 'до', after: 'после', defect: 'дефект', signature: 'подпись' };

export async function shrinkImage(file) {
  let bmp;
  try {
    bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch (e) {
    bmp = await createImageBitmap(file);
  }
  const steps = [[PH_MAX, PH_Q], [PH_MAX, 0.6], [1200, 0.6]];
  let blob = null;
  for (const [side, q] of steps) {
    const k = Math.min(1, side / Math.max(bmp.width, bmp.height));
    const w = Math.round(bmp.width * k);
    const h = Math.round(bmp.height * k);
    const cv = document.createElement('canvas');
    cv.width = w;
    cv.height = h;
    cv.getContext('2d').drawImage(bmp, 0, 0, w, h);
    blob = await new Promise(res => cv.toBlob(res, 'image/jpeg', q));
    if (!blob) break;
    if (blob.size <= PH_TARGET) break;
  }
  if (bmp.close) bmp.close();
  if (!blob) throw new Error('не удалось пережать снимок');
  return blob;
}

export function createJobPhotosUI(ctx) {
  let jobPhotosQ = [];
  let phUrls = [];

  const $ = ctx.$;
  const esc = ctx.esc;

  function state(txt, bad) {
    const el = $('jbPhotoState');
    if (!el) return;
    el.textContent = txt || '';
    el.className = 'ph-state' + (bad ? ' bad' : '');
  }

  async function render() {
    const box = $('jbPhotoList');
    if (!box) return;
    phUrls.forEach(u => { try { URL.revokeObjectURL(u); } catch (e) { console.warn('revokeObjectURL:', e); } });
    phUrls = [];
    const jobPhotos = ctx.getPhotos();
    if (!jobPhotos.length && !jobPhotosQ.length) {
      box.innerHTML = '';
      return;
    }
    const urls = {};
    try {
      const { data } = await ctx.db().storage.from('job-photos').createSignedUrls(jobPhotos.map(p => p.path), 3600);
      (data || []).forEach(r => { if (r && r.path && r.signedUrl) urls[r.path] = r.signedUrl; });
    } catch (e) {
      console.warn('createSignedUrls job-photos:', e);
    }
    const role = ctx.role();
    const uid = ctx.userId();
    const mayDel = p => role === 'admin' || (p.created_by === uid && $('jbStatus').value !== 'done');
    const sent = jobPhotos.map(p => '<div class="ph-item">'
      + (urls[p.path]
        ? ('<img src="' + esc(urls[p.path]) + '" alt="' + esc(PH_LABEL[p.kind] || '') + '" data-phv="' + esc(urls[p.path]) + '">')
        : '<div class="ph-wait">нет доступа</div>')
      + '<span class="ph-tag">' + esc(PH_LABEL[p.kind] || p.kind) + '</span>'
      + (mayDel(p) ? ('<button class="ph-del" type="button" data-phd="' + p.id + '" aria-label="Удалить снимок">×</button>') : '')
      + '</div>').join('');
    const waiting = jobPhotosQ.map(p => {
      let u = '';
      try { u = URL.createObjectURL(p.blob); phUrls.push(u); } catch (e) { console.warn('createObjectURL:', e); }
      return '<div class="ph-item pending">'
        + (u ? ('<img src="' + esc(u) + '" alt="' + esc(PH_LABEL[p.kind] || '') + '" data-phv="' + esc(u) + '">') : '<div class="ph-wait">файл</div>')
        + '<span class="ph-tag">' + esc(PH_LABEL[p.kind] || p.kind) + ' · ждёт</span>'
        + '<button class="ph-del" type="button" data-phq="' + p.qid + '" aria-label="Убрать снимок из очереди">×</button>'
        + '</div>';
    }).join('');
    box.innerHTML = sent + waiting;
    box.querySelectorAll('[data-phv]').forEach(im => {
      im.onclick = () => {
        $('phViewImg').src = im.dataset.phv;
        $('phView').hidden = false;
      };
    });
    box.querySelectorAll('[data-phd]').forEach(b => { b.onclick = () => remove(b.dataset.phd); });
    box.querySelectorAll('[data-phq]').forEach(b => {
      b.onclick = async () => {
        if (!await ctx.confirmDialog('Убрать снимок из очереди? Он ещё не отправлен и будет потерян.', { danger: true, okText: 'Убрать' })) return;
        await ctx.qDrop(+b.dataset.phq);
        await ctx.qRefresh();
        await load();
      };
    });
  }

  async function load() {
    const box = $('jbPhotoList');
    if (!box) return;
    ctx.setPhotos([]);
    jobPhotosQ = [];
    const jobId = ctx.jobEditId();
    if (!jobId) {
      box.innerHTML = '';
      state('Снимки можно добавить после создания заявки');
      return;
    }
    jobPhotosQ = (await ctx.qAll())
      .filter(i => i.kind === 'photo' && i.payload && i.payload.jobId === jobId)
      .map(i => ({ qid: i.id, kind: i.payload.kind, blob: i.payload.blob, pending: true }));
    let netFail = false;
    try {
      const { data, error } = await ctx.db()
        .from('job_photos')
        .select('id,path,kind,created_by,created_at')
        .eq('job_id', jobId)
        .order('created_at');
      if (error) throw error;
      ctx.setPhotos(data || []);
    } catch (e) {
      if (!ctx.isNetErr(e)) {
        box.innerHTML = '';
        state('Фото недоступны: ' + (e.message || e), true);
        return;
      }
      netFail = true;
    }
    await render();
    state((ctx.getPhotos().length || jobPhotosQ.length) ? '' : (netFail ? 'Нет связи — снимки покажу позже' : 'Снимков нет'));
    ctx.foldSums();
  }

  async function add(files, kind) {
    const jobId = ctx.jobEditId();
    if (!jobId || !files || !files.length) return;
    for (let i = 0; i < files.length; i++) {
      state(files.length > 1 ? ('Отправляю ' + (i + 1) + ' из ' + files.length + '…') : 'Отправляю снимок…');
      try {
        const blob = await shrinkImage(files[i]);
        const path = 'jobs/' + jobId + '/' + Date.now() + '-' + Math.random().toString(36).slice(2, 8) + '.jpg';
        const up = await ctx.db().storage.from('job-photos').upload(path, blob, { contentType: 'image/jpeg' });
        if (up.error) throw up.error;
        const { error } = await ctx.db().from('job_photos').insert({ job_id: jobId, path, kind });
        if (error) {
          try { await ctx.db().storage.from('job-photos').remove([path]); } catch (e2) { console.warn('cleanup photo:', e2); }
          throw error;
        }
      } catch (e) {
        if (ctx.isNetErr(e)) {
          let ok = false;
          try {
            const blob = await shrinkImage(files[i]);
            ok = await ctx.qPush('photo', {
              jobId,
              kind,
              blob,
              name: Date.now() + '-' + Math.random().toString(36).slice(2, 8) + '.jpg'
            });
          } catch (e2) {
            console.warn('queue photo:', e2);
            ok = false;
          }
          if (ok) continue;
          state('Нет связи и не удалось отложить снимок', true);
          return;
        }
        const left = files.length - i - 1;
        state('Не отправлено: ' + (e.message || e) + (left ? (' · осталось ' + left + ', попробуй ещё раз') : ''), true);
        await load();
        state('Не отправлено: ' + (e.message || e), true);
        return;
      }
    }
    state('');
    await load();
  }

  async function remove(id) {
    const p = ctx.getPhotos().find(x => x.id === id);
    if (!p) return;
    if (!await ctx.confirmDialog('Удалить снимок «' + (PH_LABEL[p.kind] || p.kind) + '»?', { danger: true, okText: 'Удалить' })) return;
    try {
      const { error } = await ctx.db().from('job_photos').delete().eq('id', id);
      if (error) throw error;
      try { await ctx.db().storage.from('job-photos').remove([p.path]); } catch (e) { console.warn('remove photo file:', e); }
      await load();
    } catch (e) {
      state('Не удалось удалить: ' + (e.message || e), true);
    }
  }

  function bind() {
    const addBox = $('jbPhotoAdd');
    const inp = $('jbPhotoFile');
    if (addBox && inp) {
      let kind = 'defect';
      addBox.querySelectorAll('[data-ph]').forEach(b => {
        b.onclick = () => {
          if (!ctx.jobEditId()) {
            state('Сначала создай заявку', true);
            return;
          }
          kind = b.dataset.ph;
          inp.value = '';
          inp.click();
        };
      });
      inp.onchange = () => {
        const files = [...(inp.files || [])];
        inp.value = '';
        add(files, kind);
      };
    }
    if ($('phClose')) $('phClose').onclick = () => { $('phView').hidden = true; $('phViewImg').src = ''; };
    if ($('phView')) $('phView').onclick = e => { if (e.target === $('phView')) { $('phView').hidden = true; $('phViewImg').src = ''; } };
  }

  return { bind, load, render, add, remove, state };
}
