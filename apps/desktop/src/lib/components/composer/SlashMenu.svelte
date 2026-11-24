<script lang="ts">
  // The `/` menu (W3-02c on W2-07a's combobox): the listbox the prompt box controls, in the
  // layout above the box (P2-10). Groups by source (recently used first), each row with its
  // name (the namespace faint), argument hint, aliases and description; at most 200 rows
  // with "N more, keep typing" (CU-10). A pick only fills the draft (C4): the box owns the
  // keys, the active row and the pick; this renders them.
  import type { SlashGroup, SlashItem, SlashMenuView } from '$lib/chat/composer';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';

  let {
    view,
    active,
    listId,
    optionId,
    onHover,
    onPick,
  }: {
    view: SlashMenuView;
    /** The active row's index in `view.matches`. */
    active: number;
    listId: string;
    optionId: (i: number) => string;
    onHover: (i: number) => void;
    onPick: (item: SlashItem) => void;
  } = $props();
  const t = i18n.t;

  const GROUP: Readonly<Record<SlashGroup, MessageKey>> = {
    recent: 'extensions.menu.recent',
    custom: 'extensions.menu.custom',
    plugin: 'extensions.menu.plugin',
    account: 'extensions.menu.account',
    mcpPrompt: 'extensions.menu.mcpPrompt',
    builtin: 'extensions.menu.builtin',
    other: 'extensions.menu.other',
  };

  // Each section's first row's index in `view.matches` (the ids run across groups).
  let starts = $derived.by(() => {
    const out: number[] = [];
    let at = 0;
    for (const section of view.sections) {
      out.push(at);
      at += section.items.length;
    }
    return out;
  });
</script>

<!-- In the layout, not over it: the conversation's last answer stays above the menu. -->
<div class="mb-2 overflow-hidden rounded-xl border border-border bg-popover shadow-popover" data-slash-menu>
  {#if view.matches.length === 0}
    <p class="eyebrow px-3 pt-2.5 pb-1 text-faint" aria-hidden="true">{t('composer.commands')}</p>
    <p class="px-3 pt-1 pb-3 text-[13px] text-muted-foreground" role="status">
      {t('composer.noCommands')}
    </p>
  {:else}
    <ul id={listId} class="max-h-72 overflow-y-auto p-1" role="listbox" aria-label={t('composer.commands')}>
      {#each view.sections as section, s (section.group)}
        {@const headId = `${listId}-${section.group}`}
        <li role="group" aria-labelledby={headId} data-slash-group={section.group}>
          <p id={headId} class="eyebrow px-2.5 pt-2 pb-1 text-faint" role="presentation">
            {t(GROUP[section.group])}
          </p>
          <ul role="none">
            {#each section.items as item, j (item.name)}
              {@const i = (starts[s] ?? 0) + j}
              <li
                id={optionId(i)}
                role="option"
                tabindex="-1"
                aria-selected={i === active}
                class="flex min-h-8 w-full cursor-default items-baseline gap-3 rounded-md px-2.5 py-1.5 text-left text-[13px] text-body aria-selected:bg-hover aria-selected:text-foreground"
                data-slash-item={item.name}
                data-origin={item.origin}
                onmouseenter={() => onHover(i)}
                onmousedown={(e) => e.preventDefault()}
                onclick={() => onPick(item)}
                onkeydown={() => {}}
              >
                <span class="shrink-0 font-mono">
                  <span class="text-faint">/{item.prefix}</span>{item.name.slice(
                    item.prefix.length,
                  )}{#if item.argumentHint}<span class="ml-1.5 text-faint">
                      {item.argumentHint}
                    </span>{/if}
                </span>
                {#if item.alias}
                  <span class="shrink-0 text-[12px] text-faint" data-slash-alias>
                    {t('extensions.menu.alias', { alias: item.alias })}
                  </span>
                {:else if item.aliases.length > 0}
                  <span class="shrink-0 text-[12px] text-faint" data-slash-aliases>
                    {t('extensions.menu.aliases', {
                      names: item.aliases
                        .slice(0, 3)
                        .map((a) => `/${a}`)
                        .join(', '),
                    })}
                  </span>
                {/if}
                {#if item.description}
                  <span class="min-w-0 truncate text-[12px] text-muted-foreground">{item.description}</span>
                {/if}
              </li>
            {/each}
          </ul>
        </li>
      {/each}
    </ul>
    {#if view.more > 0}
      <p class="border-t border-border px-3 py-1.5 text-[12px] text-faint" data-slash-more>
        {t('composer.commandsMore', { count: view.more })}
      </p>
    {/if}
  {/if}
</div>
