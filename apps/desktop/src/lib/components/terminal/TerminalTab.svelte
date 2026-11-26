<script lang="ts">
  // One tab of the terminal panel (shell.md 2.8): what runs in it and where, and under the pointer the
  // mark that ends its shell. The panel hears its clicks and keys.
  import { IconButton } from '$lib/components/ui';
  import { X } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ShellTab } from '$lib/terminal/panel.svelte';
  import { cn } from '$lib/utils';

  interface Props {
    tab: ShellTab;
    name: string;
    active: boolean;
    /** The panel's one tab stop. */
    stop: boolean;
    onclose: () => void;
  }

  let { tab, name, active, stop, onclose }: Props = $props();
  const t = i18n.t;
</script>

<div
  role="tab"
  tabindex={stop ? 0 : -1}
  aria-selected={active}
  aria-controls="terminal-{tab.id}"
  aria-label={name}
  class={cn(
    'group/tab relative flex h-[26px] max-w-[230px] shrink-0 items-center rounded-md px-[9px] text-label font-medium whitespace-nowrap focus-inset select-none',
    active ? 'bg-selected text-fg' : 'text-muted hover:bg-hover hover:text-fg',
  )}
  data-measure="terminal-tab"
  data-terminal-tab={tab.id}
>
  <!-- The tab is as wide as its name; under the pointer the name ends before the mark. -->
  <span class="invisible min-w-0 truncate" aria-hidden="true">{name}</span>
  <span class="absolute inset-y-0 right-[9px] left-[9px] flex items-center group-hover/tab:right-[25px]">
    <span class="min-w-0 truncate" data-terminal-name>{name}</span>
  </span>
  <span class="absolute top-[3px] right-[3px] hidden group-hover/tab:block">
    <IconButton
      label={t('shell.terminal.closeNamed', { name })}
      icon={X}
      size="xs"
      tip={false}
      tabindex={-1}
      onclick={(e) => {
        e.stopPropagation();
        onclose();
      }}
      data-terminal-close
    />
  </span>
</div>
