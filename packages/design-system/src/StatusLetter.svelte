<script lang="ts" module>
  import type { MessageKey } from '$lib/i18n/index.svelte';
  import type { FileStatus } from './types';

  // Git's letters, in the colours of what changed (never a state's: a modified file does not ask for
  // the user). An untracked file is shown as the added one it will be; a conflict is an error.
  const LOOK: Readonly<Record<FileStatus, { shows: string; color: string; name: MessageKey }>> = {
    M: { shows: 'M', color: 'text-change-mod', name: 'ui.status.modified' },
    T: { shows: 'T', color: 'text-change-mod', name: 'ui.status.typeChanged' },
    A: { shows: 'A', color: 'text-change-add', name: 'ui.status.added' },
    '?': { shows: 'A', color: 'text-change-add', name: 'ui.status.untracked' },
    D: { shows: 'D', color: 'text-change-del', name: 'ui.status.deleted' },
    R: { shows: 'R', color: 'text-change-mod', name: 'ui.status.renamed' },
    C: { shows: 'C', color: 'text-change-mod', name: 'ui.status.copied' },
    '!': { shows: '!', color: 'text-error', name: 'ui.status.conflict' },
  };
</script>

<script lang="ts">
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from './base/utils';
  import { tipProps } from './tip';
  import type { StatusLetterProps } from './types';

  let { status, from, to, class: className, ...rest }: StatusLetterProps = $props();

  let look = $derived(LOOK[status]);
  /** What a moved file says besides its letter's name: the tooltip and the description. */
  let moved = $derived(
    from === undefined ? '' : to === undefined ? from : i18n.t('ui.status.from', { from, to }),
  );
</script>

<span
  role="img"
  aria-label={i18n.t(look.name)}
  {...moved === '' ? {} : { ...tipProps({ text: moved }), 'aria-description': moved }}
  {...rest}
  class={cn('inline-block w-3.5 shrink-0 text-center text-caption font-semibold', look.color, className)}
  data-status={status}
>
  {look.shows}
</span>
