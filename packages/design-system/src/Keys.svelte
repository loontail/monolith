<script lang="ts" module>
  /** The colour of the caps' words, as a class: one a row that is off overrides (`disabled-ink`). */
  const TONE = { plain: 'text-fg', muted: 'text-muted', inherit: '' } as const;
</script>

<script lang="ts">
  // The keys of a shortcut, wherever one is named: a cap for each key, a chord as its caps side by
  // side (Ctrl, Shift, G). `md` stands on a row of its own (Settings › Keyboard); `sm` beside the
  // words of a menu row, a side bar row, a list of commands, a button, a line of text, centred on
  // them; `xs` in a tooltip, its 16 as high as its line, so the last stands in its corner, 4 from its
  // end as from its top and foot, 4 round (the tooltip's 8 less 4). `muted` where the keys only add to a row's name; `inherit` in the colour of the
  // words around them (a button's, a line's of any tone). A cap is a faint ground of its words'
  // colour with a faint edge under it, so it shows on any ground: a card, the side bar, a lit or a
  // selected row, a filled button; on a row that is off it is off with it.
  import { cn } from './base/utils';
  import type { KeysProps } from './types';

  let { keys, size = 'md', tone = 'plain', class: className, ...rest }: KeysProps = $props();
</script>

<span
  {...rest}
  class={cn(
    'inline-flex shrink-0 items-center whitespace-nowrap',
    size === 'md' ? 'gap-1' : 'gap-[3px]',
    TONE[tone],
    className,
  )}
  data-keys={size}
  data-keys-tone={tone}
>
  {#each keys as key, index (index)}
    <!-- A space to read and copy; a flex box does not draw it. -->
    {index > 0 ? ' ' : ''}<kbd>{key}</kbd>
  {/each}
</span>

<style>
  /* Its letters on the font's own line, centred in the cap: a line as high as the cap rounds them
     half a pixel high. */
  kbd {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 22px;
    height: 20px;
    padding: 0 7px;
    border-radius: var(--radius-xs);
    font-family: inherit;
    font-size: var(--fs-base);
    font-weight: var(--weight-normal);
    line-height: var(--lh-font);
    text-align: center;
    white-space: nowrap;
    isolation: isolate;
  }
  [data-keys='sm'] kbd {
    min-width: 18px;
    height: 18px;
    padding: 0 4px;
    font-size: var(--fs-caption);
  }
  [data-keys='xs'] kbd {
    min-width: 16px;
    height: 16px;
    padding: 0 4px;
    font-size: var(--fs-caption);
  }
  /* Its ground and the edge under it, of its words' colour: faint, under the words. */
  kbd::before,
  kbd::after {
    position: absolute;
    z-index: -1;
    inset: 0;
    border-radius: inherit;
    content: '';
  }
  kbd::before {
    background: currentColor;
    opacity: 0.13;
  }
  kbd::after {
    box-shadow: inset 0 -1px 0 currentColor;
    opacity: 0.22;
  }
  @media (forced-colors: active) {
    kbd {
      outline: 1px solid currentColor;
      outline-offset: -1px;
    }
    kbd::before,
    kbd::after {
      display: none;
    }
  }
</style>
