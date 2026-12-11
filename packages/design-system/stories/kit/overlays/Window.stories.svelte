<script module lang="ts">
  // Window: a window over the app (Settings): its menu at the left on the frame, its pages at the
  // right on an island set into it, the close button in the island's corner. The close button, Esc
  // and a click outside ask the parent to close it (the reason is told under the button that opens
  // it again); a dialog over it closes first, alone. Its menu's own width; a page that scrolls under
  // the close button; words that do not fit.
  import { defineMeta } from '@storybook/svelte-vite';
  import Button from '../../../src/Button.svelte';
  import CardList from '../../../src/CardList.svelte';
  import Dialog from '../../../src/Dialog.svelte';
  import {
    Book,
    Branch,
    Folder,
    Globe,
    Menu as List,
    Plug,
    Shield,
    Sliders,
    Sparkle,
    Sun,
    Terminal,
  } from '../../../src/icons';
  import NavRow from '../../../src/NavRow.svelte';
  import SettingRow from '../../../src/SettingRow.svelte';
  import Switch from '../../../src/Switch.svelte';
  import type { WindowProps } from '../../../src/types';
  import Window from '../../../src/Window.svelte';
  import Live from './parts/Live.svelte';
  import Shown from './parts/Shown.svelte';

  const LONG = 'C:/work/atlas/crates/runtime/src/session/lifecycle/resize_callers_of_the_terminal.rs';
  const NAV = [
    [Sliders, 'General'],
    [Sun, 'Appearance'],
    [List, 'Keyboard'],
    null,
    [Sparkle, 'AI accounts'],
    [Branch, 'Git profiles'],
    null,
    [Folder, 'Projects'],
    [Plug, 'Tools'],
    [Shield, 'Permissions'],
    null,
    [Terminal, 'Editor and terminal'],
    [Globe, 'Browser'],
    [Book, 'About'],
  ] as const;
  const nothing = () => undefined;

  type Args = Pick<WindowProps, 'title' | 'label' | 'closeLabel' | 'navWidth'>;

  const { Story } = defineMeta({
    title: 'Kit/Overlays/Window',
    component: Window,
    render: template,
    args: { title: 'Settings', label: 'Settings', closeLabel: 'Close settings' },
    argTypes: { navWidth: { control: { type: 'number', min: 160, max: 320, step: 10 } } },
  });
</script>

{#snippet menu(at: number)}
  <div class="grid gap-px">
    {#each NAV as entry, i (i)}
      {#if entry}
        <NavRow icon={entry[0]} iconSize={16} label={entry[1]} selected={i === at} onclick={nothing} />
      {:else}
        <span class="h-3"></span>
      {/if}
    {/each}
  </div>
{/snippet}

{#snippet page(rows: number, ask?: () => void)}
  <div class="min-h-0 flex-1 overflow-y-auto px-page-x pb-2.5">
    <div class="grid gap-page-gap pb-page-y">
      <h3 class="pt-page-y text-page">General</h3>
      <CardList label="Window" density="settings">
        <SettingRow label="Open when Windows starts"><Switch checked={false} /></SettingRow>
        <SettingRow label="Keep working in the tray"><Switch checked /></SettingRow>
      </CardList>
      <CardList label="Notify when" density="settings">
        {#each Array.from({ length: rows }, (_, i) => i) as i (i)}
          <SettingRow label="A chat needs you, case {i + 1}"><Switch checked={i % 2 === 0} /></SettingRow>
        {/each}
      </CardList>
      {#if ask}<div><Button size="sm" onclick={ask}>A dialog over the window</Button></div>{/if}
    </div>
  </div>
{/snippet}

{#snippet template(args: Args)}
  <Shown>
    {#snippet children({ open, close })}
      <Window {...args} {open} onclose={close}>
        {#snippet nav()}{@render menu(0)}{/snippet}
        {@render page(3)}
      </Window>
    {/snippet}
  </Shown>
{/snippet}

<Story name="Playground" />

<Story name="Narrow menu" args={{ navWidth: 180 }} />

<!-- A page longer than the window: it scrolls under the close button, whose band frosts. -->
<Story name="Page that scrolls" asChild>
  <Shown>
    {#snippet children({ open, close })}
      <Window {open} title="Settings" label="Settings" onclose={close}>
        {#snippet nav()}{@render menu(4)}{/snippet}
        {@render page(24)}
      </Window>
    {/snippet}
  </Shown>
</Story>

<!-- A dialog over the window: Esc closes the dialog first, alone. -->
<Story name="Dialog over it" asChild>
  <Live value={{ over: true }}>
    {#snippet children(s)}
      <Shown>
        {#snippet children({ open, close })}
          <Window {open} title="Settings" label="Settings" onclose={close}>
            {#snippet nav()}{@render menu(0)}{/snippet}
            {@render page(3, () => (s.over = true))}
          </Window>
          <Dialog open={open && s.over} title="Over the window" size="sm" onclose={() => (s.over = false)}>
            <p class="text-muted">The window stays while this one closes.</p>
            {#snippet actions()}<Button variant="ghost" onclick={() => (s.over = false)}>
                Cancel
              </Button>{/snippet}
          </Dialog>
        {/snippet}
      </Shown>
    {/snippet}
  </Live>
</Story>

<Story name="Long words" args={{ title: LONG }} />
