<script lang="ts">
  // Video and audio: Chromium's player over `monolith-fs`, which answers Range requests in parts
  // of at most 1 MiB, so seeking a large file reads only what it shows. The controls are the app's:
  // the viewers' floating bar under the picture with play, the time and the line of it (what is read
  // already, the time under the pointer), the volume, the speed, a loop, Fit or 1:1, what is known of
  // the file (Info) and full screen. Full screen is the element's: the window follows it and covers
  // its monitor, then goes back to where it was (the webview host does that). In full screen the bar
  // lies over the picture and goes while the video plays and the pointer rests. Keys where the player has the focus: Space plays and pauses,
  // Left and Right go 5 s, Up and Down the volume, M mutes, F is full screen. Containers the player
  // may not take (MKV, AVI, WMV) are tried, with a note; nothing plays until the user presses play;
  // one that does not play offers its bytes and Show in Explorer. Duration and dimensions go to the
  // file popover.
  import { onDestroy } from 'svelte';
  import {
    Button,
    CardList,
    CutText,
    IconButton,
    KeyValueRow,
    Menu,
    Popover,
    setLayerRoot,
    Slider,
    Timeline,
  } from '@monolith/design-system';
  import {
    FileTypeIcon,
    Info,
    Maximize,
    Minimize,
    Pause,
    Play,
    Repeat,
    Volume1,
    Volume2,
    VolumeX,
  } from '@monolith/design-system/icons';
  import { formatBytes } from '$lib/chat/composer';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '@monolith/design-system/utils';
  import {
    bitrate,
    clock,
    containerOf,
    frameRate,
    pictureSize,
    SEEK_STEP,
    SPEEDS,
    speedText,
    VOLUME_STEP,
  } from '$lib/viewers/media';
  import { fileUrl } from '$lib/workspace';
  import { mayNotPlay } from '$lib/workspace/preview';
  import BarGap from './BarGap.svelte';
  import CannotShow from './CannotShow.svelte';
  import HexViewer from './HexViewer.svelte';
  import type { ViewerProps } from './types';
  import ViewerBar from './ViewerBar.svelte';
  import ViewerNote from './ViewerNote.svelte';

  let { root, target, stat, viewer, visible, onfacts, entry }: ViewerProps = $props();
  const t = i18n.t;

  /** The bar's width at most, px: a video's, and a sound's without Fit and full screen. */
  const BAR = { video: 720, audio: 600 } as const;
  /** Room around the picture, px: under it the bar's 16 + 40 + 16. */
  const ROOM = { side: 20, top: 20, foot: 72 } as const;
  /** A pointer at rest this long hides the bar over a playing video in full screen. */
  const REST_MS = 2000;

  let src = $derived.by(() => {
    if (entry) return entry.url;
    const url = fileUrl(root, target.path);
    if (!url?.startsWith('http')) return url;
    return `${url}?v=${encodeURIComponent(stat.version.tag)}`;
  });
  let name = $derived(target.path.split('/').pop() || target.base);
  let unsure = $derived(mayNotPlay(name));
  let video = $derived(viewer === 'video');
  let failed = $state(false);
  /** One that does not play shows its bytes on a click. */
  let bytes = $state(false);
  let media = $state<HTMLMediaElement | null>(null);
  let stage = $state<HTMLElement | null>(null);

  let paused = $state(true);
  let current = $state(0);
  let duration = $state(0);
  let buffered = $state.raw<[number, number][]>([]);
  let volume = $state(1);
  let muted = $state(false);
  let rate = $state(1);
  let loop = $state(false);
  let natural = $state({ w: 0, h: 0 });
  let room = $state({ w: 0, h: 0 });
  let fit = $state(true);
  let fullscreen = $state(false);
  let resting = $state(false);
  let volumeOpen = $state(false);
  let infoOpen = $state(false);
  let speedOpen = $state(false);
  /** Measured while it plays at its own speed: frames shown over the media time they covered. */
  let fps = $state<number | null>(null);
  let quality = $state<{ dropped: number; total: number } | null>(null);

  // A full-screen element shows nothing outside it: its menus and popovers are drawn inside.
  setLayerRoot(() => (fullscreen ? stage : null));

  // A new version gets its own chance.
  $effect(() => {
    void src;
    failed = false;
    fps = null;
  });

  // A hidden tab stops playing (the user pressed play; hiding it is not a reason to go on).
  $effect(() => {
    if (!visible) media?.pause();
  });

  let known = $derived(Number.isFinite(duration) && duration > 0 ? duration : 0);
  let container = $derived(containerOf(name));
  let size = $derived(
    pictureSize(
      natural,
      fullscreen ? room : { w: room.w - 2 * ROOM.side, h: room.h - ROOM.top - ROOM.foot },
      fit || fullscreen,
    ),
  );
  /** The bar goes over a playing video in full screen while the pointer rests and nothing of it is open. */
  let away = $derived(fullscreen && resting && !paused && !volumeOpen && !infoOpen && !speedOpen);

  $effect(() => {
    const facts = [];
    if (known > 0) facts.push({ key: 'viewer.fact.duration' as const, value: clock(known) });
    if (natural.w > 0)
      facts.push({ key: 'viewer.fact.dimensions' as const, value: `${natural.w} × ${natural.h}` });
    onfacts?.(facts);
  });

  function readBuffered(): void {
    const r = media?.buffered;
    if (!r) return;
    const out: [number, number][] = [];
    for (let i = 0; i < r.length; i++) out.push([r.start(i), r.end(i)]);
    buffered = out;
  }

  function onloadedmetadata(): void {
    const el = media;
    if (!el) return;
    duration = el.duration;
    const v = el as HTMLVideoElement;
    if (video && v.videoWidth > 0) natural = { w: v.videoWidth, h: v.videoHeight };
    readBuffered();
  }

  function toggle(): void {
    const el = media;
    if (!el) return;
    if (el.paused || el.ended) void el.play().catch(() => {});
    else el.pause();
  }

  function seek(to: number): void {
    const el = media;
    if (!el || !(known > 0)) return;
    const at = Math.min(known, Math.max(0, to));
    el.currentTime = at;
    current = at;
  }

  function setVolume(to: number): void {
    const el = media;
    if (!el) return;
    el.volume = Math.min(1, Math.max(0, Math.round(to * 100) / 100));
    if (el.volume > 0 && el.muted) el.muted = false;
  }

  function mute(): void {
    if (media) media.muted = !media.muted;
  }

  function setRate(to: number): void {
    if (media) media.playbackRate = to;
  }

  async function toggleFullscreen(): Promise<void> {
    if (!video || !stage) return;
    try {
      if (document.fullscreenElement === stage) await document.exitFullscreen();
      else await stage.requestFullscreen();
    } catch {
      // Refused (no gesture, or the page may not): the player stays as it is.
    }
  }

  // ---- full screen and the bar that rests -------------------------------------------------------

  let restTimer: ReturnType<typeof setTimeout> | null = null;

  function stir(): void {
    resting = false;
    if (restTimer) clearTimeout(restTimer);
    restTimer = fullscreen ? setTimeout(() => (resting = true), REST_MS) : null;
  }

  $effect(() => {
    const changed = () => {
      fullscreen = stage !== null && document.fullscreenElement === stage;
      stir();
    };
    document.addEventListener('fullscreenchange', changed);
    return () => document.removeEventListener('fullscreenchange', changed);
  });

  onDestroy(() => {
    if (restTimer) clearTimeout(restTimer);
    if (stage && document.fullscreenElement === stage) void document.exitFullscreen().catch(() => {});
  });

  // ---- what is measured while it plays ----------------------------------------------------------

  $effect(() => {
    const el = media as
      (HTMLVideoElement & Partial<Pick<HTMLVideoElement, 'requestVideoFrameCallback'>>) | null;
    if (!video || !el || paused || rate !== 1 || fps !== null || !el.requestVideoFrameCallback) return;
    let first: { frames: number; time: number } | null = null;
    let handle = 0;
    const each = (_now: number, frame: VideoFrameCallbackMetadata) => {
      if (!first) first = { frames: frame.presentedFrames, time: frame.mediaTime };
      const measured = frameRate(frame.presentedFrames - first.frames, frame.mediaTime - first.time);
      if (measured !== null) fps = measured;
      else handle = el.requestVideoFrameCallback(each);
    };
    handle = el.requestVideoFrameCallback(each);
    // A seek starts the count again.
    const again = () => (first = null);
    el.addEventListener('seeking', again);
    return () => {
      el.cancelVideoFrameCallback?.(handle);
      el.removeEventListener('seeking', again);
    };
  });

  $effect(() => {
    if (!infoOpen) return;
    const q = (media as HTMLVideoElement | null)?.getVideoPlaybackQuality?.();
    quality =
      q && q.totalVideoFrames > 0 ? { dropped: q.droppedVideoFrames, total: q.totalVideoFrames } : null;
  });

  let facts = $derived(
    [
      { name: t('viewer.fact.duration'), value: clock(known) },
      { name: t('preview.media.picture'), value: natural.w > 0 ? `${natural.w} × ${natural.h}` : '' },
      { name: t('preview.media.frameRate'), value: fps === null ? '' : t('preview.media.fps', { fps }) },
      { name: t('preview.media.container'), value: container },
      { name: t('preview.media.size'), value: formatBytes(stat.size) },
      { name: t('preview.media.bitrate'), value: bitrate(stat.size, known) },
      {
        name: t('preview.media.dropped'),
        value: quality
          ? t('preview.media.droppedOf', { dropped: quality.dropped, total: quality.total })
          : '',
      },
    ].filter((fact) => fact.value !== ''),
  );

  // ---- keys ---------------------------------------------------------------------------------------

  /** A key meant for the player: its focus is in it, or on the tab's body around it. */
  function ours(e: KeyboardEvent): boolean {
    const at = e.target;
    if (!stage || !(at instanceof Element)) return false;
    if (at.closest('input, textarea, [contenteditable="true"], [role="slider"], [role^="menuitem"]'))
      return false;
    return stage.contains(at) || at === stage.closest('[data-file-body]');
  }

  function onkeydown(e: KeyboardEvent): void {
    if (!visible || failed || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || !ours(e)) return;
    const onButton = e.target instanceof Element && e.target.closest('button') !== null;
    switch (e.key) {
      case ' ':
        // A button takes its own Space.
        if (onButton) return;
        toggle();
        break;
      case 'ArrowLeft':
        seek(current - SEEK_STEP);
        break;
      case 'ArrowRight':
        seek(current + SEEK_STEP);
        break;
      case 'ArrowUp':
        setVolume(volume + VOLUME_STEP);
        break;
      case 'ArrowDown':
        setVolume(volume - VOLUME_STEP);
        break;
      case 'm':
      case 'M':
        mute();
        break;
      case 'f':
      case 'F':
        if (!video) return;
        void toggleFullscreen();
        break;
      default:
        return;
    }
    e.preventDefault();
    stir();
  }

  let VolumeIcon = $derived(muted || volume === 0 ? VolumeX : volume < 0.5 ? Volume1 : Volume2);
</script>

<svelte:window {onkeydown} />

<div class="flex h-full min-h-0 flex-col" data-media-viewer={viewer}>
  {#if bytes}
    <HexViewer {root} {target} {stat} {viewer} {visible} />
  {:else if !src || failed}
    <!-- A format the player does not take is what the file is; any other failure went wrong. -->
    <CannotShow
      {root}
      path={target.path}
      {name}
      {stat}
      text={unsure ? t('preview.media.unsupported') : t('preview.media.failed')}
      failed={!unsure}
      action={{ label: t('preview.external.bytes'), onclick: () => (bytes = true) }}
    />
  {:else}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      bind:this={stage}
      bind:clientWidth={room.w}
      bind:clientHeight={room.h}
      class={cn(
        'relative min-h-0 flex-1 overflow-hidden',
        fullscreen ? 'surface-ground' : 'surface-card',
        away && 'cursor-none',
      )}
      data-theme={fullscreen ? 'dark' : undefined}
      onpointermove={stir}
      data-media-stage
      data-fullscreen={fullscreen || undefined}
    >
      {#if video}
        <div
          class="absolute inset-0 grid overflow-auto [place-items:safe_center]"
          style:padding={fullscreen ? '0' : `${ROOM.top}px ${ROOM.side}px ${ROOM.foot}px`}
        >
          <!-- svelte-ignore a11y_media_has_caption -->
          <video
            bind:this={media}
            bind:paused
            bind:currentTime={current}
            bind:volume
            bind:muted
            bind:playbackRate={rate}
            {src}
            {loop}
            preload="metadata"
            class={cn(
              'block max-w-none',
              !fullscreen && 'rounded-sm',
              natural.w === 0 && 'invisible',
              away && 'cursor-none',
            )}
            style:width={size.w > 0 ? `${size.w}px` : undefined}
            style:height={size.h > 0 ? `${size.h}px` : undefined}
            data-preview-video
            {onloadedmetadata}
            ondurationchange={onloadedmetadata}
            onprogress={readBuffered}
            onclick={toggle}
            ondblclick={() => void toggleFullscreen()}
            data-press
            onerror={() => (failed = true)}
          ></video>
        </div>
      {:else}
        <div class="absolute inset-x-0 top-9 flex flex-col items-center gap-1.5 px-6 text-center">
          <FileTypeIcon {name} size={32} />
          <CutText text={name} tip class="mt-2.5 max-w-full text-title font-semibold" />
          <div class="text-label text-faint" data-media-meta>
            {[
              t('preview.media.audioOf', { container }),
              known > 0 ? clock(known) : '',
              formatBytes(stat.size),
            ]
              .filter(Boolean)
              .join(' · ')}
          </div>
        </div>
        <audio
          bind:this={media}
          bind:paused
          bind:currentTime={current}
          bind:volume
          bind:muted
          bind:playbackRate={rate}
          {src}
          {loop}
          preload="metadata"
          data-preview-audio
          {onloadedmetadata}
          ondurationchange={onloadedmetadata}
          onprogress={readBuffered}
          onerror={() => (failed = true)}
        ></audio>
      {/if}
      <ViewerBar label={t('preview.media.bar')} width={video ? BAR.video : BAR.audio} {away}>
        <IconButton
          size="md"
          icon={paused ? Play : Pause}
          label={paused ? t('preview.media.play') : t('preview.media.pause')}
          keys={['Space']}
          onclick={toggle}
          data-media-play
        />
        <span class="shrink-0 pl-1 text-label text-muted tabular-nums" data-media-time>
          {clock(current) || '0:00'}
        </span>
        <Timeline
          value={current}
          max={known}
          {buffered}
          label={t('preview.media.position')}
          format={clock}
          onseek={seek}
          class="mx-2.5 flex-1"
        />
        <span class="shrink-0 text-label text-muted tabular-nums" data-media-duration>
          {clock(known) || '0:00'}
        </span>
        <BarGap />
        <Popover.Root bind:open={volumeOpen}>
          <Popover.Trigger>
            {#snippet child({ props })}
              <IconButton
                {...props}
                size="md"
                icon={VolumeIcon}
                label={t('preview.media.volume')}
                data-media-volume
              />
            {/snippet}
          </Popover.Trigger>
          <Popover.Content
            side="top"
            align="center"
            width={42}
            class="min-w-0"
            label={t('preview.media.volume')}
            data-media-volumes
          >
            <!-- The slider and Mute, 26 wide and 6 round, stand 8 px into the panel's 14 round on
                 every side: one curve with its corners. -->
            <div class="flex flex-col items-center gap-1.5">
              <Slider
                vertical
                label={t('preview.media.volume')}
                min={0}
                max={1}
                step={0.05}
                value={muted ? 0 : volume}
                format={(v) => `${Math.round(v * 100)} %`}
                onchange={setVolume}
              />
              <IconButton
                size="sm"
                variant="toggle"
                icon={VolumeX}
                label={t('preview.media.mute')}
                keys={['M']}
                active={muted}
                onclick={mute}
              />
            </div>
          </Popover.Content>
        </Popover.Root>
        <Menu.Root kind="pick" bind:open={speedOpen}>
          <Menu.Trigger>
            {#snippet child({ props })}
              <Button
                {...props}
                size="strip"
                variant="ghost"
                aria-label={t('preview.media.speedIs', { speed: speedText(rate) })}
                data-media-speed
              >
                {speedText(rate)}
              </Button>
            {/snippet}
          </Menu.Trigger>
          <Menu.Content side="top" align="center" label={t('preview.media.speed')}>
            <Menu.Picks value={String(rate)} onchange={(v) => setRate(Number(v))}>
              {#each SPEEDS as s (s)}
                <Menu.Pick value={String(s)}>{speedText(s)}</Menu.Pick>
              {/each}
            </Menu.Picks>
          </Menu.Content>
        </Menu.Root>
        <IconButton
          size="md"
          variant="toggle"
          icon={Repeat}
          label={t('preview.media.loop')}
          active={loop}
          onclick={() => (loop = !loop)}
          data-media-loop
        />
        {#if video}
          <Button
            size="strip"
            variant="ghost"
            aria-label={t('preview.media.sizeIs', { size: fit ? t('preview.media.fit') : '1:1' })}
            disabled={fullscreen}
            onclick={() => (fit = !fit)}
            data-media-fit={fit ? 'fit' : 'actual'}
          >
            {fit ? t('preview.media.fit') : '1:1'}
          </Button>
          <BarGap />
        {/if}
        <Popover.Root bind:open={infoOpen}>
          <Popover.Trigger>
            {#snippet child({ props })}
              <IconButton {...props} size="md" icon={Info} label={t('preview.media.info')} data-media-info />
            {/snippet}
          </Popover.Trigger>
          <Popover.Content
            side="top"
            align="end"
            width={290}
            pad="info"
            label={t('preview.media.info')}
            data-media-facts
          >
            <CutText text={name} tip class="pb-2 text-label text-muted caps-top" />
            <CardList>
              {#each facts as fact (fact.name)}
                <KeyValueRow name={fact.name} value={fact.value} data-media-fact />
              {/each}
            </CardList>
          </Popover.Content>
        </Popover.Root>
        {#if video}
          <IconButton
            size="md"
            icon={fullscreen ? Minimize : Maximize}
            label={fullscreen ? t('preview.media.exitFullscreen') : t('preview.media.fullscreen')}
            keys={['F']}
            onclick={() => void toggleFullscreen()}
            data-media-fullscreen
          />
        {/if}
      </ViewerBar>
    </div>
    <ViewerNote notes={unsure ? [{ id: 'mayNotPlay', text: t('preview.media.maybe') }] : []} />
  {/if}
</div>
