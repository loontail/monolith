<script module lang="ts">
  // A permission rule of Settings > Permissions (the app's RuleRow): what it allows, asks or denies,
  // in words, where it is written, and its cross; removed, it stays struck through with Undo. Over
  // the dev mocks' rules of the first account: every form of rule, the organization's (the others
  // then unused), a rule removed, and a removal its file refused.
  import { defineMeta } from '@storybook/svelte-vite';
  import RuleRow from '$lib/components/settings/permissions/RuleRow.svelte';
  import { rules } from '$lib/stores';
  import Card from './Card.svelte';
  import { CLICK } from './press';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/RuleRow',
    component: RuleRow,
    parameters: {
      mocks: 'ref',
      setup: async () => {
        await rules.open('refpersonal');
        return {};
      },
    },
  });

  /** The first rule's cross clicked. */
  const removed = (flags = '') => ({
    mocks: `ref${flags}`,
    setup: async () => {
      await rules.open('refpersonal');
      const first = rules.items[0];
      if (first) await rules.remove(first.key, CLICK);
      return {};
    },
  });
</script>

{#snippet list()}
  <Card label="Rules">
    {#each rules.items as item, index (index)}<RuleRow {item} />{/each}
  </Card>
{/snippet}

<Story name="Rules" template={list} />
<Story name="Every form of rule" parameters={{ mocks: 'ref,rules-hidden' }} template={list} />
<Story name="The organization's" parameters={{ mocks: 'ref,rules-managed' }} template={list} />
<Story name="Removed, with Undo" parameters={removed()} template={list} />
<Story name="Its file is marked read-only" parameters={removed(',rules-read-only')} template={list} />
<Story name="Its file was changed meanwhile" parameters={removed(',rules-changed')} template={list} />
<Story
  name="Hover and focus"
  parameters={{
    pseudo: {
      hover: '[data-rule]:first-child button',
      'focus-visible': '[data-rule]:nth-child(2) button',
    },
  }}
  template={list}
/>
