import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import { cardKind, type CardKind } from '$lib/cards/model';
import { permissionCard } from '$lib/dev/mocks/cards';
import { en } from '$lib/i18n/en';
import type { InteractionKind } from '$lib/runtime/types';
import SlotHarness from '$lib/slots/SlotHarness.svelte';
import SlotProbe from '$lib/slots/SlotProbe.svelte';
import type { CardEntry } from '$lib/stores/sessions.svelte';
import InteractionCard from './InteractionCard.svelte';
import { CARD_VARIANTS } from './variants';

const KINDS: CardKind[] = ['permission', 'question', 'plan', 'elicitation', 'other'];
/** The registry's keys: every kind, and the tools with a card of their own (W3-01c). */
const VARIANTS = [...KINDS, 'workflow'] as const;
const entry = (): CardEntry => ({
  request: permissionCard('s1', Date.now()),
  status: 'open',
  answeredWith: null,
  error: null,
});
const card = (props: Record<string, unknown>) =>
  render(SlotHarness, { props: { component: InteractionCard, props } }).body;

describe('card variant registry (W2-00b)', () => {
  it('has a label and an icon for every card kind', () => {
    expect(Object.keys(CARD_VARIANTS).sort()).toEqual([...VARIANTS].sort());
    for (const kind of VARIANTS) {
      expect(en[CARD_VARIANTS[kind].label], kind).toBeTypeOf('string');
      expect(CARD_VARIANTS[kind].icon, kind).toBeTypeOf('function');
      // Permission, plan and Workflow cards have bodies of their own; the others use the
      // built-in form.
      if (kind === 'permission' || kind === 'plan' || kind === 'workflow')
        expect(CARD_VARIANTS[kind].body, kind).toBeTypeOf('function');
      else expect(CARD_VARIANTS[kind].body, kind).toBeUndefined();
    }
  });

  it('is keyed by the interaction kind', () => {
    const of = (type: string) => cardKind({ type } as InteractionKind);
    expect(['permission', 'question', 'planApproval', 'elicitation', 'somethingNew'].map(of)).toEqual(KINDS);
  });

  it('renders the variant label, and a variant body in place of the built-in one', () => {
    const plain = card({ entry: entry() });
    expect(plain).toContain('Permission');
    expect(plain).toContain('cargo test -p dardanus-bridge');
    expect(plain).not.toContain('data-slot-probe');
    const variants = { ...CARD_VARIANTS, permission: { ...CARD_VARIANTS.permission, body: SlotProbe } };
    const custom = card({ entry: entry(), variants });
    expect(custom).toContain('data-slot-probe="entry"');
    expect(custom).not.toContain('cargo test -p dardanus-bridge');
    // The runtime's options stay the card's own.
    expect(custom).toContain('Allow once');
  });
});
