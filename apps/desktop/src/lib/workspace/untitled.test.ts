// Unsaved new files: their text is kept as it is typed, and a closed one that holds text asks first.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TabRef } from '$lib/layout/strip';
import { UNTITLED_KEY, UNTITLED_SAVE_MS, UntitledTexts } from './untitled.svelte';

const A = 'file:untitled:1';
const B = 'file:untitled:2';
const tab = (id: string): TabRef => ({ id, kind: 'file', title: '', projectId: 'p1', untitled: 1 });

function storage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: vi.fn((key: string, value: string) => void values.set(key, value)),
  };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('the texts of new files', () => {
  it('are kept a moment after they are typed, and read again', () => {
    const store = storage();
    const texts = new UntitledTexts(store, () => {});
    texts.set(A, 'n');
    texts.set(A, 'notes');
    expect(store.setItem).not.toHaveBeenCalled();
    vi.advanceTimersByTime(UNTITLED_SAVE_MS);
    expect(store.setItem).toHaveBeenCalledOnce();
    expect(new UntitledTexts(store, () => {}).text(A)).toBe('notes');
    expect(texts.unsafe).toBe(0);
  });

  it('that cannot be kept are unsafe until a file has them', () => {
    const store = storage();
    store.setItem.mockImplementation(() => {
      throw new Error('full');
    });
    const texts = new UntitledTexts(store, () => {});
    texts.set(A, 'notes');
    texts.set(B, '');
    texts.flush();
    expect(texts.unsafe).toBe(1);
    texts.forget([A]);
    expect(texts.unsafe).toBe(0);
  });

  it.each(['not json', '[]', 'null', '{"file:untitled:1":3}'])('start empty over %s', (kept) => {
    const texts = new UntitledTexts(storage({ [UNTITLED_KEY]: kept }), () => {});
    expect([texts.text(A), texts.isDirty(A)]).toEqual(['', false]);
  });
});

describe('closing', () => {
  it('asks for those that hold text only', () => {
    const closed: string[][] = [];
    const texts = new UntitledTexts(storage(), (ids) => closed.push(ids));
    texts.set(A, 'notes');
    expect(texts.hold([tab(A), tab(B)])).toEqual([A]);
    expect(texts.asking.map((t) => t.id)).toEqual([A]);
    texts.answer(false);
    expect([texts.asking, texts.text(A), closed]).toEqual([[], 'notes', []]);
    texts.hold([tab(A)]);
    texts.answer(true);
    expect([texts.text(A), closed]).toEqual(['', [[A]]]);
    expect(texts.hold([tab(A)])).toEqual([]);
  });
});
