import postcss from 'postcss';
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';

const ROOT = resolve(dirname(new URL(import.meta.url).pathname), '..');
const SRC = join(ROOT, 'src');

function collectJsFiles(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) collectJsFiles(full, out);
    else if (entry.endsWith('.js')) out.push(full);
  }
  return out;
}

describe('CSS cascade manifest (src/styles.css)', () => {
  const manifestPath = join(SRC, 'styles.css');
  const manifest = readFileSync(manifestPath, 'utf8');
  const imports = [...manifest.matchAll(/@import\s+['"]([^'"]+)['"]\s*;/g)].map(m => m[1]);

  it('imports every referenced stylesheet and each file exists on disk', () => {
    expect(imports.length).toBeGreaterThanOrEqual(20);
    for (const rel of imports) {
      const target = resolve(SRC, rel);
      expect(existsSync(target), `Missing stylesheet referenced in src/styles.css: ${rel}`).toBe(true);
    }
  });

  it('keeps deterministic cascade tier order (base -> DS -> planner -> mockup-v65 -> GPS record)', () => {
    const idx = name => imports.indexOf(name);
    expect(idx('./base-legacy.css')).toBe(0);
    expect(idx('./ui/application-design-system.css')).toBeGreaterThan(idx('./base-legacy.css'));
    // Стили графика — один файл (п. 13): основа, вид по макету v13 и приложение в прежнем порядке каскада.
    expect(idx('./planner-graph.css')).toBeGreaterThan(idx('./ui/application-design-system.css'));
    expect(idx('./planner-statistics.css')).toBeGreaterThan(idx('./planner-graph.css'));
    expect(idx('./mockup-v65.css')).toBeGreaterThan(idx('./planner-graph.css'));
    expect(idx('./gps-record/record.css')).toBeGreaterThan(idx('./mockup-v65.css'));
    // GPS-запись — один слой без !important: прежние «Сверка», v17 и окно правки удалены.
    for (const gone of ['./journal-settlement.css','./gps-lane.css','./gps-record.css','./fin/gps-editor.css']) expect(idx(gone)).toBe(-1);
    expect(readFileSync(resolve(SRC, 'gps-record/record.css'), 'utf8')).not.toContain('!important');
  });

  it('rejects shadow declarations masked by the workspace reset', () => {
    const blocked = [];
    for (const rel of imports.slice(imports.indexOf('./workspace-ui.css'))) {
      const sheet = postcss.parse(readFileSync(resolve(SRC, rel), 'utf8'));
      sheet.walkDecls('box-shadow', decl => {
        if (decl.important || decl.value === 'none' || /::[-\w]+-slider-thumb/.test(decl.parent.selector)) return;
        blocked.push(rel + ' ' + decl.parent.selector);
      });
    }
    expect(blocked).toEqual([]);
  });

  it('routes all production CSS imports exclusively through src/app.js -> src/styles.css', () => {
    const jsFiles = collectJsFiles(SRC);
    const cssImportsByFile = [];
    for (const file of jsFiles) {
      const code = readFileSync(file, 'utf8');
      const matches = [...code.matchAll(/^\s*import\s+['"]([^'"]+\.css)['"]\s*;?/gm)].map(m => m[1]);
      if (matches.length) {
        cssImportsByFile.push({ file: file.slice(ROOT.length + 1), matches });
      }
    }
    expect(cssImportsByFile).toEqual([
      { file: 'src/app.js', matches: ['./styles.css'] }
    ]);
  });
});
