<script lang="ts">
  // The end of a turn that ended without an answer to say it under: what the turn took, at the right
  // where an answer's line says it.
  import { spentWords } from '$lib/chat/messages';
  import type { Spent } from '$lib/chat/turns';
  import { i18n } from '$lib/i18n/index.svelte';

  let { spent }: { spent: Spent } = $props();
  const t = i18n.t;
</script>

<p class="flex min-h-[26px] items-center justify-end text-label text-muted tabular-nums" data-turn-spent>
  {spentWords(spent, t)}
</p>
