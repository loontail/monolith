<script lang="ts">
  // The end of the chat's last turn: Copy under its answer. It always stands there (H19: no action
  // shows only under the pointer).
  import { CopyButton } from '$lib/components/ui';
  import type { TextItem } from '$lib/chat/timeline.svelte';
  import { i18n } from '$lib/i18n/index.svelte';

  interface Props {
    /** The texts of the last answer, for Copy. */
    answer: readonly TextItem[];
  }

  let { answer }: Props = $props();
  const t = i18n.t;
</script>

<div class="flex h-[26px] items-center gap-3" data-measure="foot" data-turn-foot>
  <CopyButton
    text={() => answer.map((a) => a.text).join('\n\n')}
    label={t('work.copyAnswer')}
    size="sm"
    data-copy-answer
  />
</div>
