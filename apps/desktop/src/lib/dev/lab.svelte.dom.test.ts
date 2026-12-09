// The variant lab's answer: what <html> says, also when a derived value asks first, and as it changes.

import { flushSync } from 'svelte';
import { expect, it } from 'vitest';
import { labVariant } from './lab.svelte';

it('answers an attribute set before it was first asked, from a derived value, and follows it', async () => {
  const root = document.documentElement;
  root.setAttribute('data-lab-probe', 'b');
  let seen = '';
  const stop = $effect.root(() => {
    const look = $derived(labVariant('probe'));
    $effect(() => {
      seen = look;
    });
  });
  flushSync();
  expect(seen).toBe('b');
  root.setAttribute('data-lab-probe', 'c');
  await new Promise((done) => setTimeout(done, 0));
  flushSync();
  expect(seen).toBe('c');
  root.removeAttribute('data-lab-probe');
  await new Promise((done) => setTimeout(done, 0));
  flushSync();
  expect(seen).toBe('a');
  stop();
});
