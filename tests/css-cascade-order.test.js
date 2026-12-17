import postcss from 'postcss';
import { execFileSync } from 'node:child_process';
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

  it('keeps the v13 stylesheet reproducible', () => {
    execFileSync(process.execPath, ['scripts/extract-approved-planner.mjs', '--check'], { cwd: ROOT });
  });

  it('imports every referenced stylesheet and each file exists on disk', () => {
    expect(imports.length).toBeGreaterThanOrEqual(20);
    for (const rel of imports) {
      const target = resolve(SRC, rel);
      expect(existsSync(target), `Missing stylesheet referenced in src/styles.css: ${rel}`).toBe(true);
    }
  });

  it('keeps deterministic cascade tier order (base -> DS -> planner -> mockup-v65 -> journal-settlement)', () => {
    const idx = name => imports.indexOf(name);
    expect(idx('./base-legacy.css')).toBe(0);
    expect(idx('./ui/application-design-system.css')).toBeGreaterThan(idx('./base-legacy.css'));
    expect(idx('./planner-workspace.css')).toBeGreaterThan(idx('./ui/application-design-system.css'));
    expect(idx('./planner-approved.css')).toBeGreaterThan(idx('./planner-workspace.css'));
    expect(idx('./planner-integration.css')).toBeGreaterThan(idx('./planner-approved.css'));
    expect(idx('./mockup-v65.css')).toBeGreaterThan(idx('./planner-integration.css'));
    expect(idx('./journal-settlement.css')).toBeGreaterThan(idx('./mockup-v65.css'));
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
