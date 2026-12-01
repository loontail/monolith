<script lang="ts">
  // The Context panel's page, named after the panel in its header ("Context / Overview"), and the
  // menu of its four pages with the one on screen checked. A pick shows the page (the home where it
  // was scrolled, another at its top); the focus comes back to this button, or, on the way home, to
  // the home's row that showed a thing of Loaded. Esc here, as anywhere on a page, goes home.
  import { Button, Menu, type IconComponent } from '$lib/components/ui';
  import { Gauge, Info, Package, ScrollText } from '$lib/components/ui/icons';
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
  <span class="-mx-0.5 shrink-0 text-faint" aria-hidden="true">/</span>
  <Menu.Root kind="pick">
    <Menu.Trigger>
      {#snippet child({ props })}
        <Button bind:ref={button} {...withEsc(props)} variant="crumb" size="sm" chevron data-context-pages>
          {t(PAGE[page].label)}
        </Button>
      {/snippet}
    </Menu.Trigger>
    <!-- Under its button, at its left. -->
    <Menu.Content offset={6} align="start" label={t('ctx.pages')} {focusBack}>
      <Menu.Picks value={page} onchange={(next) => pick(next as ContextPage)}>
        {#each CONTEXT_PAGES as p (p)}
          <Menu.Pick value={p} icon={PAGE[p].icon}>{t(PAGE[p].label)}</Menu.Pick>
        {/each}
      </Menu.Picks>
    </Menu.Content>
  </Menu.Root>
{/if}
