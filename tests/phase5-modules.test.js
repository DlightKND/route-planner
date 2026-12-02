import { describe, it, expect } from 'vitest';
import { parseMaterials, fmtMaterials, parseManuals, fmtManuals } from '../src/app/work-catalog-admin.js';
import { isNetErr } from '../src/app/offline-store.js';

describe('Phase 5 extracted app modules', () => {
  it('round-trips catalog materials and manuals cleanly', () => {
    const mats = parseMaterials('Фильтр; 2; шт\nМасло гидравлическое; 10.5; л\n\n');
    expect(mats).toEqual([
      { name: 'Фильтр', qty: 2, unit: 'шт' },
      { name: 'Масло гидравлическое', qty: 10.5, unit: 'л' }
    ]);
    expect(fmtMaterials(mats)).toBe('Фильтр;2;шт\nМасло гидравлическое;10.5;л');

    const manuals = parseManuals('Схема ТО | https://example.com/to.pdf\nhttps://example.com/only-url');
    expect(manuals).toEqual([
      { name: 'Схема ТО', url: 'https://example.com/to.pdf' },
      { name: 'https://example.com/only-url', url: 'https://example.com/only-url' }
    ]);
    expect(fmtManuals(manuals)).toBe('Схема ТО|https://example.com/to.pdf\nhttps://example.com/only-url|https://example.com/only-url');
  });

  it('classifies transient network errors accurately for offline queueing', () => {
    expect(isNetErr(new Error('Failed to fetch'))).toBe(true);
    expect(isNetErr(new Error('NetworkError when attempting to fetch'))).toBe(true);
    expect(isNetErr(new Error('Превышен таймаут соединения'))).toBe(true);
    expect(isNetErr(new Error('permission denied for table jobs'))).toBe(false);
  });
});
