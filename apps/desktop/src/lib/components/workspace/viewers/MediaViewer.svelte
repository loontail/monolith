<script lang="ts">
  // Video and audio (W3-06b; ide-program §2.5): Chromium's player over `monolith-fs`, which
  // answers Range requests in parts of at most 1 MiB, so seeking a large file reads only what
  // it shows. Containers the player may not take (MKV, AVI, WMV) are tried, with "Open with
  // the default app" beside them; nothing plays until the user presses play.
  import { formatBytes } from '$lib/chat/composer';
  import { i18n } from '$lib/i18n/index.svelte';
  import { fileUrl } from '$lib/workspace';
  import { openWith } from '$lib/workspace/external';
  import { mayNotPlay } from '$lib/workspace/preview';
  import type { ViewerProps } from './types';

  let { root, target, stat, viewer, visible }: ViewerProps = $props();
  const t = i18n.t;

  let src = $derived(fileUrl(root, target.path));
  let name = $derived(target.path.split('/').pop() || target.base);
  let unsure = $derived(mayNotPlay(name));
  let failed = $state(false);
  let media = $state<HTMLMediaElement | null>(null);
  let facts = $state<{ duration: number; w: number; h: number } | null>(null);

  // A hidden tab stops playing (the user pressed play; hiding it is not a reason to go on).
  $effect(() => {
    if (!visible) media?.pause();
  });

  function onloadedmetadata(e: Event & { currentTarget: HTMLMediaElement }): void {
    const el = e.currentTarget;
    const v = el as HTMLVideoElement;
    facts = { duration: el.duration, w: v.videoWidth ?? 0, h: v.videoHeight ?? 0 };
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
  <div class="grid min-h-0 flex-1 place-items-center overflow-auto bg-code p-6">
    {#if !src || failed}
      <div class="flex flex-col items-center gap-3 text-center" role="status">
        <p class="text-[13px] text-muted-foreground">
          {unsure ? t('preview.media.unsupported') : t('preview.media.failed')}
        </p>
        <button
          type="button"
          class="rounded-md border border-border px-3 py-1 text-[12.5px] text-body hover:bg-hover"
          onclick={() => void openWith(root, target.path, 'default')}
        >
          {t('paths.menu.defaultApp')}
        </button>
      </div>
    {:else if viewer === 'video'}
      <!-- svelte-ignore a11y_media_has_caption -->
      <video
        bind:this={media}
        {src}
        controls
        preload="metadata"
        class="max-h-full max-w-full rounded-md bg-black"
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
  <footer
    class="flex h-7 shrink-0 items-center gap-1.5 border-t border-border px-3 text-[11.5px] text-faint tabular-nums"
  >
    {#if unsure && !failed}<span class="text-state-attention">{t('preview.media.maybe')}</span>{/if}
    <span class="flex-1"></span>
    {#if facts}
      {#if facts.w > 0}<span>{facts.w} × {facts.h}</span><span>·</span>{/if}
      {#if clock(facts.duration)}<span>{clock(facts.duration)}</span><span>·</span>{/if}
    {/if}
    <span>{formatBytes(stat.size)}</span>
    <span>·</span>
    <span>{stat.mime || viewer}</span>
  </footer>
</div>
