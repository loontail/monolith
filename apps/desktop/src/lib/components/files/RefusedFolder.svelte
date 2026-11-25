<script lang="ts">
  // Why a folder shows nothing (files-editor.md 2.1): the core refuses it as a root (Monolith's data
  // folder, a protected place) or it is not there. With `repository` (its name) it is about one
  // repository Git does not list. The action that helps: Show in Explorer, or Try again for a folder
  // that is not available.
  import { EmptyState } from '$lib/components/ui';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import type { RootRefusal } from '$lib/ipc/bindings';

  interface Props {
    reason: RootRefusal | null;
    repository?: string;
    /** Shows the folder in Explorer. */
    onreveal?: () => void;
    /** Asks the core again. */
    onretry?: () => void;
  }

  let { reason, repository, onreveal, onretry }: Props = $props();
  const t = i18n.t;
  const FOLDER: Readonly<Record<RootRefusal, MessageKey>> = {
    dataRoot: 'files.refused.dataRoot',
    denied: 'files.refused.denied',
    unavailable: 'files.refused.unavailable',
  };
  const REPOSITORY: Readonly<Record<RootRefusal, MessageKey>> = {
    dataRoot: 'git.refused.dataRoot',
    denied: 'git.refused.denied',
    unavailable: 'git.refused.unavailable',
  };

  let action = $derived.by(() => {
    if (reason === 'unavailable' && onretry) return [{ label: t('ui.tryAgain'), onclick: onretry }];
    if (reason !== 'unavailable' && onreveal) return [{ label: t('files.reveal'), onclick: onreveal }];
    return [];
  });
</script>

{#if reason}
  <EmptyState
    title={repository}
    text={t((repository === undefined ? FOLDER : REPOSITORY)[reason])}
    actions={action}
    data-refused-folder={reason}
  />
{/if}
