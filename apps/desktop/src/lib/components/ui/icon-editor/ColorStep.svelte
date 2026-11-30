<script lang="ts">
  // The icon editor's second step: the palette's 24 colours, each as the finished mark with the sign
  // chosen, in the order of their hues; the chosen one ringed and ticked, those the others of its
  // kind have marked with a dot (their names in its tooltip). A colour under the pointer or the focus
  // is tried in the preview; arrows move in the grid of six.
  import { colorName } from '$lib/glyphNames';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { IDENTITY_COLORS, type MarkLook } from '$lib/identity';
  import { cn } from '$lib/utils';
  import { Check } from '../icons';
  import Pressable from '../Pressable.svelte';
  import { tipProps } from '../tip';
  import MarkOf from './MarkOf.svelte';
  import type { MarkKind, UsedColor } from './types';

  let {
    kind,
    look,
    name,
    made,
    used = [],
    onhover,
    onpick,
  }: {
    kind: MarkKind;
    look: MarkLook;
    name: string;
    made: string;
    used?: readonly UsedColor[];
    onhover: (color: string | null) => void;
    onpick: (color: string) => void;
  } = $props();

  const t = i18n.t;
  const COLUMNS = 6;
  let chosen = $derived(look.color?.toLowerCase() ?? null);
  let grid = $state<HTMLElement | null>(null);

  const usedBy = (color: string): string[] =>
    used.filter((u) => u.color.toLowerCase() === color).map((u) => u.name);

  function onkeydown(event: KeyboardEvent): void {
    const step: Record<string, number> = {
      ArrowRight: 1,
      ArrowLeft: -1,
      ArrowDown: COLUMNS,
      ArrowUp: -COLUMNS,
    };
    if (!(event.key in step) || !grid) return;
    event.preventDefault();
    const buttons = [...grid.querySelectorAll<HTMLElement>('[data-color]')];
    const at = buttons.indexOf(document.activeElement as HTMLElement);
    const next = Math.max(0, Math.min(buttons.length - 1, (at < 0 ? 0 : at) + (step[event.key] ?? 0)));
    buttons[next]?.focus();
  }

  let tabColor = $derived(
    IDENTITY_COLORS.some((c) => c.value === chosen) ? chosen : IDENTITY_COLORS[0]?.value,
  );
</script>

<div class="flex items-center justify-between px-0.5 pt-0.5 text-label text-faint">
  <span>{t('mark.editor.colours', { count: IDENTITY_COLORS.length })}</span>
  {#if used.length > 0}
    <span class="inline-flex items-center gap-1.5 text-caption">
      <i class="inline-block size-[5px] rounded-full bg-faint" aria-hidden="true"></i>
      {t(`mark.editor.used.${kind}` as MessageKey)}
    </span>
  {/if}
</div>
<!-- svelte-ignore a11y_no_noninteractive_element_interactions (the arrows of the colours in it) -->
<div
  bind:this={grid}
  class="grid grid-cols-6 gap-0.5"
  role="group"
  aria-label={t('mark.editor.colour')}
  onpointerleave={() => onhover(null)}
  {onkeydown}
  data-color-step
>
  {#each IDENTITY_COLORS as color (color.id)}
    {@const others = usedBy(color.value)}
    {@const label = colorName(t, color.value) ?? color.id}
    {@const on = color.value === chosen}
    <Pressable
      class={cn(
        'group grid justify-items-center gap-0.5 rounded-md pt-[5px] pb-1.5 text-caption leading-4 text-muted transition-colors over:bg-hover over:text-fg focus-visible:bg-hover',
        on && 'font-semibold text-fg',
      )}
      tabindex={color.value === tabColor ? 0 : -1}
      aria-pressed={on}
      aria-label={others.length > 0
        ? `${label}, ${t('mark.editor.usedBy', { names: others.join(', ') })}`
        : label}
      {...others.length > 0 ? tipProps({ text: t('mark.editor.usedBy', { names: others.join(', ') }) }) : {}}
      onpointerenter={() => onhover(color.value)}
      onfocus={() => onhover(color.value)}
      onblur={() => onhover(null)}
      onclick={() => onpick(color.value)}
      data-color={color.value}
    >
      <span
        class={cn(
          'relative grid size-12 place-items-center',
          on
            ? 'inset-ring-2 inset-ring-fg forced-colors:inset-ring-[Highlight]'
            : 'group-hover:inset-ring-2 group-hover:inset-ring-edge',
        )}
        style:border-radius={kind === 'account' ? '999px' : '13px'}
      >
        <MarkOf {kind} look={{ ...look, color: color.value }} {name} {made} size={40} />
        {#if on}
          <span
            class="absolute -right-px -bottom-px grid size-[18px] place-items-center rounded-full bg-fg text-card ring-2 ring-card"
          >
            <Check size={12} class="stroke-[2.6]" />
          </span>
        {/if}
      </span>
      <span class="flex items-center">
        {label}
        {#if others.length > 0}
          <i class="ml-1 inline-block size-[5px] rounded-full bg-faint" aria-hidden="true" data-color-used
          ></i>
        {/if}
      </span>
    </Pressable>
  {/each}
</div>
