<script lang="ts" module>
  /** The places of the stack; one of them shows the notices at a time. */
  export type NoticePlaceName = 'side' | 'floating' | 'window';
</script>

<script lang="ts">
  // Outcomes without a place of their own (shell.md 2.15). They stand at the foot of the side bar,
  // over its line; without a side bar, or while a dialog is open, at the window's foot on the left,
  // where they cover neither the composer nor a commit button nor the terminal nor the dialog, and
  // the browser's page makes room (where not even a card has room beside a dialog, they wait unseen
  // until it closes); while the Settings window is open, at the foot of its page. The stack never
  // grows past its place: it scrolls, and a new notice is scrolled to. An info goes after a while
  // that does not pass while the pointer or the focus is on it; an error stays until it is closed.
  import { tick } from 'svelte';
  import { NoticeCard } from '$lib/components/ui';
  import { Ban, Check } from '$lib/components/ui/icons';
  import { overlays } from '$lib/overlays.svelte';
  import { layout, notices } from '$lib/stores';
  import { expires, NOTICE_MS, type Notice } from '$lib/stores/notices.svelte';
  import { cn } from '$lib/utils';
  import {
    keepClear,
    NOTICE_EDGE,
    NOTICE_WIDTH,
    noticePlace,
    openDialog,
    wholeFoot,
    type NoticePlace,
  } from './notices';

  let { place }: { place: NoticePlaceName } = $props();

  /** What is under the stack moves by itself (a composer that grows): looked at this often. */
  const LOOK_MS = 250;

  let stack: HTMLElement | undefined = $state();
  let spot = $state<NoticePlace | null>(null);
  /** No card has room beside the dialog: they wait, unseen, until it closes. */
  let waiting = $state(false);

  /** Where they stand now: the Settings window is the sheet; a dialog over all makes them float. */
  let host = $derived.by((): NoticePlaceName => {
    const modal = overlays.list.findLast((o) => o.kind === 'dialog' || o.kind === 'sheet');
    if (modal) return modal.kind === 'sheet' ? 'window' : 'floating';
    return layout.sideBar ? 'side' : 'floating';
  });
  let here = $derived(host === place);
  let floating = $derived(place === 'floating');

  const goes = (notice: Notice) => (card: HTMLElement) =>
    notice.sticky ? undefined : expires(card, () => notices.dismiss(notice.id), NOTICE_MS);

  /** The newest card is in view: it stays there while the stack's room changes. */
  let pinned = true;

  function onscroll(): void {
    if (stack) pinned = stack.scrollTop + stack.clientHeight >= stack.scrollHeight - 2;
  }

  async function keepNewest(): Promise<void> {
    await tick();
    if (stack && pinned) stack.scrollTop = stack.scrollHeight;
  }

  function placeAgain(): void {
    if (!floating || !here || !stack || stack.offsetHeight === 0) return;
    const { left, width } = stack.getBoundingClientRect();
    const bar = document.querySelector('[data-measure="title-bar"]')?.getBoundingClientRect().bottom ?? 0;
    const ceiling = bar + NOTICE_EDGE;
    // All of it, also what scrolls now.
    const height = stack.scrollHeight;
    const found = noticePlace({ left, width, height }, window.innerHeight, ceiling, keepClear());
    waiting = found === null && openDialog() !== null;
    const next = found ?? wholeFoot(window.innerHeight, ceiling);
    if (next.bottom === spot?.bottom && next.max === spot.max) return;
    spot = next;
    void keepNewest();
  }

  function onresize(): void {
    placeAgain();
    void keepNewest();
  }

  // Only while it holds a notice: an empty stack has nothing to place, and the window stays idle.
  $effect(() => {
    if (!floating || !here || !stack || notices.items.length === 0) return;
    void [notices.items, layout.active, layout.terminalOpen, layout.panelShown, overlays.list];
    placeAgain();
    const looking = setInterval(placeAgain, LOOK_MS);
    return () => clearInterval(looking);
  });

  // A new notice, and the stack that takes them over, show the newest.
  let newest = 0;
  $effect(() => {
    const id = here ? (notices.items.at(-1)?.id ?? 0) : 0;
    if (id > newest) {
      pinned = true;
      // Placed and bounded first, then scrolled.
      void tick().then(() => {
        placeAgain();
        return keepNewest();
      });
    }
    newest = id;
  });
</script>

<svelte:window {onresize} />

<div
  bind:this={stack}
  {onscroll}
  class={cn(
    'flex min-h-0 flex-col gap-1.5 overflow-y-auto',
    place === 'floating' && 'fixed left-3 z-notice max-w-[calc(100vw-24px)] empty:hidden',
    floating && waiting && 'pointer-events-none invisible',
    place === 'side' && 'mt-auto max-h-[60%] shrink-0 [&:has(>*)]:pb-2',
    place === 'window' && 'max-h-[40%] shrink-0 px-[34px] [&:has(>*)]:pt-1.5 [&:has(>*)]:pb-3',
  )}
  style:width={floating ? `${NOTICE_WIDTH}px` : undefined}
  style:bottom={floating ? `${spot?.bottom ?? NOTICE_EDGE}px` : undefined}
  style:max-height={floating && spot ? `${spot.max}px` : undefined}
  data-notices={place}
>
  {#if here}
    {#each notices.items as notice (notice.id)}
      <div
        class={cn(
          'animate-in fade-in-0 slide-in-from-bottom-2',
          place === 'window' && 'w-[320px] max-w-full',
        )}
        {@attach goes(notice)}
      >
        <NoticeCard
          icon={notice.kind === 'error' ? Ban : Check}
          tone={notice.kind === 'error' ? 'error' : 'fg'}
          action={notice.action
            ? { label: notice.action.label, onclick: () => notices.act(notice.id) }
            : undefined}
          onclose={() => notices.dismiss(notice.id)}
          data-notice={notice.id}
        >
          {notice.text}
        </NoticeCard>
      </div>
    {/each}
  {/if}
</div>
