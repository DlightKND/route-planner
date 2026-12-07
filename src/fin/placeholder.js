const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
}[c]));

export function financePlaceholderHTML({
  title = 'Финансы перестраиваются',
  note = 'Расчёт сметы, план-факта и итогов переносится в новую финансовую систему.',
  compact = false
} = {}) {
  return `<section class="fin-placeholder${compact ? ' is-compact' : ''}" data-fin-surface aria-label="${esc(title)}">
  <div class="fin-placeholder-badge">Этап 2</div>
  <h3 class="fin-placeholder-title">${esc(title)}</h3>
  <p class="fin-placeholder-note">${esc(note)}</p>
</section>`;
}

export function mountFinancePlaceholder(root, opts = {}) {
  if (!root) return { load: async () => {}, destroy: () => {} };
  root.innerHTML = financePlaceholderHTML(opts);
  return {
    load: async () => {},
    destroy: () => {
      if (root) root.innerHTML = '';
    }
  };
}
