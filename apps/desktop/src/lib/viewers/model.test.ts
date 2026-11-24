// The 3D viewer's tab (W5-04): its lengths and units, its time limit against the frame's own,
// its caps, and that three.js stays in the frame.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { openLimitMs } from '../../../src-viewers/model/limits';
import { modelLoadLimit, textHead } from './model';
import { BUFFER_CAP, MODEL_MAX, MODEL_RESOURCE_MAX, MODEL_WARN, TRANSFER_MAX } from './protocol';
import { fileUnit, formatLength, formatSize, shortNumber } from './units';

describe('units', () => {
  it('convert where the file names its unit', () => {
    expect(formatSize([0.08, 0.05, 0.017], 1, 'file')).toBe('0.08 × 0.05 × 0.017 m');
    expect(formatSize([0.08, 0.05, 0.017], 1, 'mm')).toBe('80 × 50 × 17 mm');
    expect(formatSize([80, 60, 26], 0.001, 'file')).toBe('80 × 60 × 26 mm');
    expect(formatSize([1, 1, 1], 0.0254, 'mm')).toBe('25.4 × 25.4 × 25.4 mm');
    expect(formatLength(254, 0.01, 'in')).toBe('100 in');
  });

  it('only label bare numbers', () => {
    expect(formatSize([80, 50, 17], null, 'file')).toBe('80 × 50 × 17');
    expect(formatSize([80, 50, 17], null, 'mm')).toBe('80 × 50 × 17 mm');
    expect(formatSize([80, 50, 17], null, 'in')).toBe('80 × 50 × 17 in');
    // An FBX scale factor without a name.
    expect(fileUnit(0.0123)).toBe('');
    expect(fileUnit(1e-6)).toBe('µm');
  });

  it('numbers stay short', () => {
    expect(shortNumber(1234.5678)).toBe('1,234.6');
    expect(shortNumber(40_960_000_000)).toBe('4.096E10');
    expect(shortNumber(5_000_000)).toBe('5,000,000');
    expect(shortNumber(0.00000123)).toBe('1.23E-6');
    expect(shortNumber(0)).toBe('0');
  });
});

describe('limits', () => {
  it('warns above 200 MB, refuses above 1 GB; larger files go by capability URL', () => {
    expect(MODEL_WARN).toBe(200 * 1024 * 1024);
    expect(MODEL_MAX).toBe(1024 * 1024 * 1024);
    expect(TRANSFER_MAX).toBeLessThan(MODEL_WARN);
    expect(MODEL_RESOURCE_MAX).toBeLessThanOrEqual(BUFFER_CAP);
  });

  it('gives the frame time to say itself that a model takes too long', () => {
    for (const size of [0, 1e6, 64 * 2 ** 20, 2 ** 30]) {
      expect(modelLoadLimit(size)).toBe(openLimitMs(size) + 15_000);
    }
  });

  it('knows a text by its first bytes', () => {
    expect(textHead(new TextEncoder().encode('solid a'))).toBe(true);
    expect(textHead(new Uint8Array([115, 0, 1]))).toBe(false);
    expect(textHead(new Uint8Array(0))).toBe(false);
  });
});

describe('the app’s own bundle', () => {
  it('holds no three.js: only the viewer frame’s worker imports it', () => {
    const src = fileURLToPath(new URL('../..', import.meta.url));
    const found: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.(ts|js|svelte)$/u.test(name) && !name.endsWith('.test.ts')) {
          if (/from '(three|fflate)(\/|')|import\('(three|fflate)/u.test(readFileSync(path, 'utf8')))
            found.push(path);
        }
      }
    };
    walk(src);
    expect(found).toEqual([]);
    const manifest = JSON.parse(readFileSync(join(src, '..', 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
    };
    expect(Object.keys(manifest.dependencies)).not.toContain('three');
    // The page itself starts its worker only when a model opens.
    const page = readFileSync(join(src, '..', 'src-viewers', 'model', 'main.ts'), 'utf8');
    expect(page).not.toMatch(/from 'three/u);
  });
});
