<script lang="ts">
  // The end of a turn: the files it changed, and Copy under the last answer of the chat. Copy always
  // stands there (H19: no action shows only under the pointer).
  import { CopyButton } from '$lib/components/ui';
  import type { TextItem } from '$lib/chat/timeline.svelte';
  import type { TurnFile } from '$lib/chat/turnFiles';
  import { i18n } from '$lib/i18n/index.svelte';
  import ChangedFilesMenu from './ChangedFilesMenu.svelte';

  interface Props {
    files: readonly TurnFile[];
    /** The texts of the last answer, for Copy. */
    answer: readonly TextItem[];
  }

  let { files, answer }: Props = $props();
  const t = i18n.t;
</script>

<div class="flex h-[26px] items-center gap-3" data-measure="foot" data-turn-foot>
  {#if files.length > 0}<ChangedFilesMenu {files} />{/if}
  {#if answer.length > 0}
    <CopyButton
      text={() => answer.map((a) => a.text).join('\n\n')}
      label={t('work.copyAnswer')}
      size="sm"
      data-copy-answer
    />
  {/if}
</div>
