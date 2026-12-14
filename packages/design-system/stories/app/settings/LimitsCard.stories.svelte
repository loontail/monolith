<script module lang="ts">
  // An account's limits in Settings (the app's LimitsCard): each plan window, how much of it is used
  // and when it resets, when the figures came, and Check; over the dev mocks, every state of the
  // figures: read, none, a day old, every kind, a model's own week, read for a while, not read,
  // not reported, checking.
  import { defineMeta } from '@storybook/svelte-vite';
  import LimitsCard from '$lib/components/accounts/LimitsCard.svelte';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/LimitsCard',
    component: LimitsCard,
    parameters: { mocks: 'ref' },
    args: { id: 'refpersonal' },
    render: template,
  });
</script>

{#snippet template(args: { id: string })}
  <div class="max-w-doc"><LimitsCard {...args} /></div>
{/snippet}

<Story name="Read" />
<Story name="An organization's account" args={{ id: 'refwork' }} />
<Story name="None" parameters={{ mocks: 'ref,acc-limits-none' }} />
<Story name="A day old" parameters={{ mocks: 'ref,acc-limits-old' }} />
<Story name="Every kind, extra usage in use" parameters={{ mocks: 'ref,acc-limits-all' }} />
<Story name="A model's own week" parameters={{ mocks: 'ref,acc-limits-model' }} />
<Story name="Read for a while" parameters={{ mocks: 'ref,acc-limits-loading', start: false }} />
<Story name="Not read" parameters={{ mocks: 'ref,acc-limits-failed' }} />
<Story name="Not reported" parameters={{ mocks: 'ref,acc-limits-unreported' }} />
<Story name="Checking" parameters={{ mocks: 'ref,acc-limits-checking' }} />
