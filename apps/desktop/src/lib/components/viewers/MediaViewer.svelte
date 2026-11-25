<script lang="ts">
  // Video and audio (W3-06b; files-editor.md 2.11): Chromium's player over `monolith-fs`, which
  // answers Range requests in parts of at most 1 MiB, so seeking a large file reads only what it
  // shows. The player's own controls are its bar. Containers the player may not take (MKV, AVI, WMV)
  // are tried, with a note; nothing plays until the user presses play. Duration and dimensions go
  // to the file popover.
  import { ErrorState } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { fileUrl } from '$lib/workspace';
  import { openWith } from '$lib/workspace/external';
  import { mayNotPlay } from '$lib/workspace/preview';
  import type { ViewerProps } from './types';
  import ViewerNote from './ViewerNote.svelte';

  let { root, target, stat, viewer, visible, onfacts }: ViewerProps = $props();
  const t = i18n.t;

  let src = $derived.by(() => {
    const url = fileUrl(root, target.path);
    if (!url?.startsWith('http')) return url;
    return `${url}?v=${encodeURIComponent(stat.version.tag)}`;
  });
  let name = $derived(target.path.split('/').pop() || target.base);
  let unsure = $derived(mayNotPlay(name));
  let failed = $state(false);
  let media = $state<HTMLMediaElement | null>(null);

  // A new version gets its own chance.
  $effect(() => {
    void src;
    failed = false;
  });

  // A hidden tab stops playing (the user pressed play; hiding it is not a reason to go on).
  $effect(() => {
    if (!visible) media?.pause();
  });

  function onloadedmetadata(e: Event & { currentTarget: HTMLMediaElement }): void {
    const el = e.currentTarget;
    const v = el as HTMLVideoElement;
    const facts = [];
    if (v.videoWidth > 0)
      facts.push({ key: 'viewer.fact.dimensions' as const, value: `${v.videoWidth} × ${v.videoHeight}` });
    const time = clock(el.duration);
    if (time) facts.unshift({ key: 'viewer.fact.duration' as const, value: time });
    onfacts?.(facts);
  }

  function clock(seconds: number): string {
    if (!Number.isFinite(seconds)) return '';
    const s = Math.round(seconds);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const pad = (n: number) => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
  }
</script>

<div class="flex h-full min-h-0 flex-col" data-media-viewer={viewer}>
  {#if !src || failed}
    <ErrorState
      scale="page"
      text={unsure ? t('preview.media.unsupported') : t('preview.media.failed')}
      actions={[
        { label: t('paths.menu.defaultApp'), onclick: () => void openWith(root, target.path, 'default') },
      ]}
    />
  {:else}
    <div class="grid min-h-0 flex-1 place-items-center overflow-auto surface-card p-6">
      {#if viewer === 'video'}
        <!-- svelte-ignore a11y_media_has_caption -->
        <video
          bind:this={media}
          {src}
          controls
          preload="metadata"
          class="max-h-full max-w-full rounded-sm surface-side"
          data-preview-video
          {onloadedmetadata}
          onerror={() => (failed = true)}
        ></video>
      {:else}
        <audio
          bind:this={media}
          {src}
          controls
          preload="metadata"
          class="w-[min(560px,100%)]"
          data-preview-audio
          {onloadedmetadata}
          onerror={() => (failed = true)}
        ></audio>
      {/if}
    </div>
    <ViewerNote notes={unsure ? [{ id: 'mayNotPlay', text: t('preview.media.maybe') }] : []} />
  {/if}
</div>
