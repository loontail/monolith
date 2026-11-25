<script lang="ts">
  // Outcomes without a place of their own (shell.md 2.15): at the foot of the side bar, over its line;
  // without a side bar at the foot of the centre, where they cover neither the composer nor a commit
  // button nor the terminal, and the browser's page makes room. An info goes after a while that does
  // not pass while the pointer or the focus is on it; an error stays until it is closed. Cards that
  // wait for an answer (NOTICE_CARDS) stand above them.
  import { NoticeCard } from '$lib/components/ui';
  import { Ban, Check } from '$lib/components/ui/icons';
  import { layout, notices } from '$lib/stores';
  import { expires, NOTICE_MS, type Notice } from '$lib/stores/notices.svelte';
  import { cn } from '$lib/utils';
  import { NOTICE_CARDS } from '../notices/slots';
  import { keepClear, NOTICE_EDGE, NOTICE_WIDTH, noticeBottom } from './notices';

  let { floating = false }: { floating?: boolean } = $props();

  /** What is under the stack moves by itself (a composer that grows): looked at this often. */
  const LOOK_MS = 250;

  let stack: HTMLElement | undefined = $state();
  let bottom = $state(NOTICE_EDGE);

  const goes = (notice: Notice) => (card: HTMLElement) =>
    notice.sticky ? undefined : expires(card, () => notices.dismiss(notice.id), NOTICE_MS);

  function place(): void {
    if (!stack || stack.offsetHeight === 0) return;
    const { left, width, height } = stack.getBoundingClientRect();
    bottom = noticeBottom({ left, width, height }, window.innerHeight, keepClear());
  }

  $effect(() => {
    if (!floating || !stack) return;
    void [notices.items, layout.active, layout.terminalOpen, layout.panelShown];
    place();
    const looking = setInterval(place, LOOK_MS);
    return () => clearInterval(looking);
  });
</script>

<svelte:window onresize={place} />

<div
  bind:this={stack}
  class={cn(
    'flex min-h-0 flex-col gap-1.5',
    floating
      ? 'fixed left-3 z-notice max-w-[calc(100vw-24px)] empty:hidden'
      : 'relative z-notice max-h-[60vh] shrink-0 overflow-y-auto [&:has(>*)]:pb-2',
  )}
  style:width={floating ? `${NOTICE_WIDTH}px` : undefined}
  style:bottom={floating ? `${bottom}px` : undefined}
  data-notices={floating ? 'floating' : 'side'}
>
  {#each NOTICE_CARDS as card (card.id)}
    <card.component />
  {/each}
  {#each notices.items as notice (notice.id)}
    <div class="animate-in fade-in-0 slide-in-from-bottom-2" {@attach goes(notice)}>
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
</div>
