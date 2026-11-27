<script lang="ts">
  // What the list says while it has no rows and none are on their way. Beside a row that adds, the
  // list is a list box, which holds options only: the words are one that cannot be chosen.
  import { i18n } from '$lib/i18n/index.svelte';
  import { pickOf } from './pick.svelte';
  import type { PickEmptyProps } from './types';

  let { text, shown }: PickEmptyProps = $props();

  const { control } = pickOf();
  const t = i18n.t;
</script>

{#if shown ?? (control.count === 0 && !control.loading)}
  <div
    {...control.hasRows ? { role: 'option', 'aria-selected': 'false', 'aria-disabled': 'true' } : {}}
    class="flex min-h-9 items-center px-2.5 py-1.5 wrap-anywhere text-muted"
    aria-live="polite"
  >
    {text ?? t('ui.nothingMatches')}
  </div>
{/if}
