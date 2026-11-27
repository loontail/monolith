// Search's index of Settings against what it indexes: the languages of the server catalog, each by
// its own name.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { en } from '$lib/i18n/en';
import { settingRows } from '$lib/search/all';
import { entryOf } from '$lib/components/settings/sections';
import { hitText, SETTINGS_INDEX } from './index';

describe('the index of Settings', () => {
  it('has a row for each language of the catalog, and for no other', () => {
    const catalog = readFileSync(
      new URL('../../../../../crates/monolith-lsp-manager/catalog/servers.toml', import.meta.url),
      'utf8',
    );
    const ids = [...catalog.matchAll(/^languages = \[([^\]]*)\]/gmu)].flatMap((m) =>
      [...(m[1] ?? '').matchAll(/"([^"]+)"/gu)].map((l) => l[1]),
    );
    expect(ids.length).toBeGreaterThan(10);
    const rows = SETTINGS_INDEX.filter((hit) => hit.section === 'editor' && hit.name !== undefined);
    expect(rows.map((hit) => hit.row).sort()).toEqual([...new Set(ids)].sort());
  });

  it('finds a language by its name, and the shell of terminals apart from the Shell language', () => {
    const found = (word: string) =>
      settingRows(
        SETTINGS_INDEX,
        [word],
        (hit) => hitText(hit, (key) => en[key]),
        (hit) => en[entryOf(hit.section).label],
      ).map((r) => r.item.row);
    expect(found('python')[0]).toBe('python');
    expect(found('powershell')).toEqual(['terminal-shell']);
    const rows = SETTINGS_INDEX.map((hit) => `${hit.section}/${hit.row ?? ''}`);
    expect(new Set(rows).size).toBe(rows.length);
  });
});
