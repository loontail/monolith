// The sheet or table picker of a file's header: grouped, with the rows a file counts, a field that
// filters a long list, and the place of the one shown among many.

import type { Component } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DataTable } from '$lib/ipc/bindings';
import { $, all, cleanup, click, settle, show } from '@monolith/design-system/dom';
import TablePicker from './TablePicker.svelte';

afterEach(cleanup);

const table = (name: string, more: Partial<DataTable> = {}): DataTable => ({
  name,
  kind: 'table',
  hidden: false,
  rows: null,
  columns: [],
  ...more,
});

const NOTES = [
  table('notebooks', { rows: 3 }),
  table('notes', { rows: 120 }),
  table('recent_notes', { kind: 'view' }),
];

function picker(tables: DataTable[], current: number) {
  const onpick = vi.fn();
  show(TablePicker as unknown as Component<Record<string, unknown>>, {
    tables,
    current,
    label: 'Tables',
    onpick,
  });
  return onpick;
}

const groups = () =>
  all('[data-data-tables] [role="group"]').map((g) => g.textContent?.replace(/\s+/g, ' ').trim());
const rows = () => all('[data-data-tables] [data-pick-row]').map((r) => r.dataset.value);

async function type(text: string): Promise<void> {
  const field = $('[data-data-tables] input') as HTMLInputElement;
  field.value = text;
  field.dispatchEvent(new Event('input', { bubbles: true }));
  await settle();
}

describe('the table picker', () => {
  it('names the one shown, and what it is', () => {
    picker(NOTES, 2);
    expect($('[data-data-table]').textContent?.replace(/\s+/g, ' ').trim()).toBe('recent_notes view');
  });

  it('groups tables and views, with the rows the file counts', async () => {
    const onpick = picker(NOTES, 2);
    await click('[data-data-table]');
    expect(groups()).toEqual(['Tables notebooks 3 rows notes 120 rows', 'Views recent_notes']);
    expect(document.querySelector('[data-data-tables] input'), 'a short list has no field').toBeNull();
    await click('[data-data-tables] [data-pick-row][data-value="1"]');
    expect(onpick).toHaveBeenCalledWith(1);
    expect(document.querySelector('[data-data-tables]'), 'it closes').toBeNull();
  });

  it('a sheet that is hidden says so', async () => {
    picker([table('Budget', { kind: 'sheet' }), table('Lists', { kind: 'sheet', hidden: true })], 0);
    await click('[data-data-table]');
    expect(groups()).toEqual(['Sheets Budget Lists hidden']);
  });

  it('filters a long list, and says where the one shown stands', async () => {
    const many = [
      ...Array.from({ length: 30 }, (_, i) => table(`t${String(i).padStart(2, '0')}`, { rows: i })),
      table('invoice_lines', { rows: 96_310 }),
      table('invoices', { rows: 21_904 }),
      table('v_open_invoices', { kind: 'view' }),
      table('v_daily', { kind: 'view' }),
    ];
    picker(many, 31);
    expect($('[data-data-table]').textContent?.replace(/\s+/g, ' ').trim()).toBe('invoices 32 of 34');
    await click('[data-data-table]');
    await type('INV');
    expect(groups()).toEqual([
      'Tables · 2 of 32 invoice_lines 96,310 rows invoices 21,904 rows',
      'Views · 1 of 2 v_open_invoices',
    ]);
    expect(rows()).toEqual(['30', '31', '32']);
    await type('nothing like it');
    expect(rows()).toEqual([]);
  });
});
