<script lang="ts">
  // The outcome of something that has no place of its own ("Archived …", with Undo). An error stays
  // until it is closed; who shows it decides how long the others stay.
  import { i18n } from '$lib/i18n/index.svelte';
  import { overlay } from './base/overlays.svelte';
  import { cn } from './base/utils';
  import Button from './Button.svelte';
  import IconButton from './IconButton.svelte';
  import { X } from './icons';
  import { fullText } from './text';
  import { toneText } from './tone';
  import type { NoticeCardProps } from './types';

  let {
    icon: Icon,
    tone = 'fg',
    action,
    onclose,
    ground = false,
    class: className,
    children,
    ...rest
  }: NoticeCardProps = $props();

  const t = i18n.t;
  // Over the page, as a menu: its cross stands 4 px into its 10 (under forced colours past the border's
  // pixel).
  const RADIUS = 10;

  let failed = $derived(tone === 'error');
</script>

<div
  role={failed ? 'alert' : 'status'}
  data-overlay="notice"
  class={cn(
    'flex min-w-0 items-baseline gap-icon rounded-pop border py-box ps-pop pe-1 text-row shadow-float frost',
    ground ? 'surface-ground glass:[--frost:var(--frost-ground)]' : 'surface-card',
    failed ? 'border-line-strong' : 'border-line',
    className,
  )}
  {...rest}
  {@attach overlay('notice', RADIUS)}
>
  <!-- On the words' first line, however many they take: a line of theirs, which stands on their first
       baseline (the card aligns its parts by it, the words where an action beside them centres
       them), its sign in the line's middle. -->
  <span class="shrink-0" data-notice-sign>
    <Icon size={16} class={cn('inline', toneText[tone])} />
  </span>
  <!-- The action's label stands 18 px beside the words while they keep 10em, else under them in line
       with theirs (a ghost hung by its padding); words break between themselves, a word only where it
       is longer than the line. The ghost gives back 4 px of its own padding over and under its label,
       so a label under the words stands as far from the card's foot as the words from its top; the
       gap over it gives them back between the two. -->
  <span class="flex min-w-0 flex-1 flex-wrap items-center gap-x-4.5 gap-y-1">
    <span
      class="line-clamp-4 min-w-[min(100%,10em)] flex-[1_1_0] wrap-break-word select-text"
      use:fullText
      data-notice-text
    >
      {@render children()}
    </span>
    {#if action}
      <Button variant="ghost" size="sm" busy={action.busy} class="-my-1 -ml-2.5" onclick={action.onclick}>
        {action.label}
      </Button>
    {/if}
  </span>
  <!-- In the toast's corner, whatever its height: 4 from its top as from its end, 6 round (10 less 4). -->
  <IconButton
    label={t('ui.close')}
    icon={X}
    size="sm"
    tip={false}
    class="-my-2 self-start"
    onclick={onclose}
  />
</div>
