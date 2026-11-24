<script lang="ts">
  // A tab kind whose view has not landed yet (W4-04's repository view, W4-08b's browser).
  // Nothing in the app opens these kinds until their packages land (ui-v2 R1: no teasers);
  // a tab restored from an older layout shows this quiet line.
  import { i18n } from '$lib/i18n/index.svelte';
  import type { TabViewProps } from './tab-kinds';

  let { tab }: TabViewProps = $props();
  const t = i18n.t;
</script>

<div class="grid h-full place-items-center text-[13px] text-faint" data-tab-placeholder={tab.kind}>
  {t('layout.placeholder')}
</div>
