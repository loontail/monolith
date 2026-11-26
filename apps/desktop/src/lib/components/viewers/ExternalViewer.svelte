<script lang="ts">
  // A file only its own app shows here (W3-06b; files-editor.md 2.11): a centred block that says what
  // it is, with [Open in the default app] (only where the core opens it: never programs and
  // scripts), [Show in Explorer] and its bytes. Type and size are the file popover's.
  import { EmptyState } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { defaultAppAllows, openWith } from '$lib/workspace/external';
  import HexViewer from './HexViewer.svelte';
  import type { ViewerProps } from './types';

  let props: ViewerProps = $props();
  const t = i18n.t;
  let bytes = $state(false);
  let name = $derived(props.target.path.split('/').pop() || props.target.base);
  /** The core's answer for this name (`defaultAppAllows`). */
  let defaultApp = $state(false);
  $effect(() => {
    let alive = true;
    void defaultAppAllows(name).then((ok) => {
      if (alive) defaultApp = ok;
    });
    return () => {
      alive = false;
    };
  });
  let actions = $derived([
    ...(defaultApp
      ? [
          {
            label: t('paths.menu.defaultApp'),
            onclick: () => void openWith(props.root, props.target.path, 'default'),
          },
        ]
      : []),
    {
      label: t('paths.menu.explorer'),
      onclick: () => void openWith(props.root, props.target.path, 'explorer'),
    },
    { label: t('preview.external.bytes'), onclick: () => (bytes = true) },
  ]);
</script>

{#if bytes}
  <HexViewer {...props} />
{:else}
  <div class="flex h-full min-h-0 flex-col" data-external-viewer={props.stat.kind}>
    <EmptyState scale="page" title={name} text={t('preview.external.note')} {actions} />
  </div>
{/if}
