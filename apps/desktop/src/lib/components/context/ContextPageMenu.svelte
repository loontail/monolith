<script lang="ts">
  // The Context panel's page, named after the panel in its header ("Context / Overview"), a step of
  // the header's path that opens the menu of its four pages with the one on screen checked. A pick
  // shows the page (the home where it was scrolled, another at its top); the focus comes back to this
  // step, or, on the way home, to the home's row that showed a thing of Loaded. Esc here, as anywhere
  // on a page, goes home.
  import { Crumb, Menu, type IconComponent } from '@monolith/design-system';
  import { Gauge, Info, Package, ScrollText } from '@monolith/design-system/icons';
  import { CONTEXT_PAGES, type ContextPage } from '$lib/context/pages';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { layout } from '$lib/stores';
  import type { PanelContext } from '../shell/registry';
  import { goHome, showContextPage } from './nav';

  let { context }: { context: PanelContext } = $props();
  const t = i18n.t;

  const PAGE: Readonly<Record<ContextPage, { label: MessageKey; icon: IconComponent }>> = {
    home: { label: 'ctx.page.home', icon: Gauge },
    loaded: { label: 'ctx.page.loaded', icon: Package },
    log: { label: 'ctx.page.log', icon: ScrollText },
    session: { label: 'ctx.page.session', icon: Info },
  };

  let page = $derived(layout.context.page);
  let button: HTMLButtonElement | null = $state(null);
  /** The page of the last pick, once it is drawn: the home's row it went back to, or null. */
  let shown: Promise<HTMLElement | null> | null = null;

  function pick(next: ContextPage): void {
    shown = showContextPage(next);
  }

  /** The menu closed: after a pick, the focus goes to that row, else to this button. */
  function focusBack(): boolean {
    const after = shown;
    shown = null;
    if (after === null) return true;
    void after.then((row) => (row ?? button)?.focus({ preventScroll: true }));
    return false;
  }

  /** The trigger's own keys (Enter, Space and the down arrow open the menu), then Esc: home. */
  function withEsc(props: Record<string, unknown>): Record<string, unknown> {
    const own = props.onkeydown as ((event: KeyboardEvent) => void) | undefined;
    return {
      ...props,
      onkeydown: (event: KeyboardEvent) => {
        own?.(event);
        if (event.key !== 'Escape' || event.defaultPrevented || page === 'home') return;
        event.preventDefault();
        event.stopPropagation();
        void goHome();
      },
    };
  }
</script>

{#if context.chat}
  <Menu.Root kind="pick">
    <Menu.Trigger>
      {#snippet child({ props })}
        <!-- Whole: the panel's name gives way before it. -->
        <Crumb
          bind:ref={button}
          {...withEsc(props)}
          sep="/"
          text={t(PAGE[page].label)}
          chevron
          class="shrink-0"
          data-context-pages
        />
      {/snippet}
    </Menu.Trigger>
    <!-- Under its button, at its left. -->
    <Menu.Content align="start" label={t('ctx.pages')} {focusBack}>
      <Menu.Picks value={page} onchange={(next) => pick(next as ContextPage)}>
        {#each CONTEXT_PAGES as p (p)}
          <Menu.Pick value={p} icon={PAGE[p].icon}>{t(PAGE[p].label)}</Menu.Pick>
        {/each}
      </Menu.Picks>
    </Menu.Content>
  </Menu.Root>
{/if}
