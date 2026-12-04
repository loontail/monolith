<script lang="ts">
  // Context, Log: its filter, every line or Problems, in a band under the panel's head. The band is
  // the Log's own head over its lines (`data-over`, ContextView): they run on under it, seen through
  // its frost while scrolled, and end on the line at its foot. 14 px over the chips, as a page's
  // first row stands under the panel's head, and 4 under them, so the card stands 18 px under them.
  import { Chips } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { LogFilter } from './LogPage.svelte';

  let { value = $bindable(), height = $bindable(0) }: { value: LogFilter; height?: number } = $props();
  const t = i18n.t;
</script>

<div
  bind:offsetHeight={height}
  class="relative z-sticky shrink-0 px-3.5 pt-3.5 pb-1"
  data-pane-head
  data-over
  data-log-filter
>
  <Chips
    label={t('ctx.log.label')}
    items={[
      { value: 'all', label: t('ctx.log.all') },
      { value: 'problems', label: t('ctx.log.problems') },
    ]}
    {value}
    onchange={(v: LogFilter) => (value = v)}
  />
</div>
