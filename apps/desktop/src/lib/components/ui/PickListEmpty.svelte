<script lang="ts">
  // What the list says while it has no rows and none are on their way.
  import { i18n } from '$lib/i18n/index.svelte';
  import { pickOf } from './pick.svelte';
  import type { PickEmptyProps } from './types';

  let { text, shown }: PickEmptyProps = $props();

  const { control } = pickOf();
  const t = i18n.t;
</script>

<!-- Inside a list box (an Add row below it makes one) it is a row that cannot be picked: a list box
     holds rows only. It says itself what it says in either. -->
{#if shown ?? (control.count === 0 && !control.loading)}
  <div
    class="flex min-h-9 items-center px-2.5 py-1.5 wrap-anywhere text-muted"
    role={control.hasRows ? 'option' : undefined}
    aria-disabled={control.hasRows ? 'true' : undefined}
    aria-selected={control.hasRows ? 'false' : undefined}
    aria-live="polite"
  >
    {text ?? t('ui.nothingMatches')}
  </div>
{/if}
