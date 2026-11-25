<script lang="ts">
  // One tab of the terminal panel (shell.md 2.8): what runs in it and where, and under the pointer the
  // mark that ends its shell. The panel hears its clicks and keys.
  import { IconButton, Tip } from '$lib/components/ui';
  import { X } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { plainPlace } from '$lib/layout/title';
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

<Tip text={tab.cwd === null ? '' : plainPlace(tab.cwd)} side="top">
  {#snippet children({ props })}
    <div
      {...props}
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
      <span class="min-w-0 truncate">{name}</span>
      <!-- On the ground of an active tab, so the name does not show through. -->
      <span class="absolute top-[3px] right-[3px] hidden rounded-sm bg-selected group-hover/tab:block">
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
  {/snippet}
</Tip>
