<script lang="ts">
  // One row of Settings, Tools: what it is, whose it is, its switch and its
  // menu. The switch moves at once and comes back when the change failed; the row then says why, with
  // "Try again". The organization's rows keep their switch, off, with the reason. A row without a switch
  // or a menu keeps their places, so every row's columns and height are the same.
  import { Button, IconButton, Menu, SettingRow, Switch } from '@monolith/design-system';
  import { Booklet, Ellipsis, Plug, Servers, Terminal } from '@monolith/design-system/icons';
  import { visibleLine } from '@monolith/design-system/visibleText';
  import { i18n } from '$lib/i18n/index.svelte';
  import { tools } from '$lib/stores';
  import { failureText } from '$lib/tools/errors';
  import { hookTip, lockWhy, menuLabel, menuName, rowName, scopeText, twins } from '$lib/tools/model';
  import type { ToolMenu, ToolRow } from '$lib/tools/port';
  import type { UserEvent } from '@monolith/design-system/gate';

  let { row, rows }: { row: ToolRow; rows: readonly ToolRow[] } = $props();

  const t = i18n.t;
  const ICONS = { server: Servers, skill: Booklet, plugin: Plug, hook: Terminal } as const;

  let name = $derived(rowName(row, t));
  let busy = $derived(tools.busy.has(row.id));
  let failed = $derived(tools.failed.get(row.id) ?? null);
  let menu = $derived(
    row.menu.filter((item) => item !== 'options' || !(row.pluginId && tools.noOptions.has(row.pluginId))),
  );
  let toggle = $state<HTMLButtonElement | null>(null);
  /** "Try again" stays while its change runs: the focus stays on it. */
  let retrying = $state(false);

  async function retry(event: UserEvent): Promise<void> {
    retrying = true;
    await tools.retry(row, event);
    retrying = false;
    // It went through: the button goes, and the focus goes to the switch it was for.
    if (!tools.failed.has(row.id)) toggle?.focus();
  }

  let tip = $derived(
    row.hook
      ? hookTip(row, t)
      : twins(rows, row) && row.place
        ? `${name}\n${visibleLine(row.place)}`
        : undefined,
  );

  function select(item: ToolMenu, click: UserEvent): void {
    switch (item) {
      case 'signIn':
        void tools.startSignIn(row, click);
        break;
      case 'options':
        void tools.openOptions(row, click);
        break;
      case 'update':
        void tools.startUpdate(row);
        break;
      case 'edit':
        void tools.edit(row, click);
        break;
      case 'remove':
        tools.startRemove(row);
        break;
      case 'accountSettings':
        tools.accountSettings(row, click);
        break;
    }
  }
</script>

<SettingRow
  label={name}
  {tip}
  icon={ICONS[row.group]}
  value={scopeText(row, t)}
  detail={failed ? failureText(t, row, failed.error) : undefined}
  detailTone="error"
  data-tool-row={row.id}
  data-tool-group={row.group}
>
  {#if failed || retrying}
    <Button
      variant="ghost"
      size="sm"
      {busy}
      aria-label={t('tools.tryAgainOf', { name })}
      onclick={(event) => void retry(event)}
    >
      {t('ui.tryAgain')}
    </Button>
  {/if}
  {#if row.switchable}
    <Switch
      bind:ref={toggle}
      checked={row.on}
      {busy}
      disabled={row.locked !== null}
      why={lockWhy(row, t)}
      onchange={(on, event) => void tools.set(row, on, event)}
      data-tool-switch={row.id}
    />
  {:else}
    <span class="w-switch shrink-0" aria-hidden="true"></span>
  {/if}
  {#if menu.length > 0}
    {@const label = menuName(menu, name, t)}
    <Menu.Root kind="action">
      <Menu.Trigger>
        {#snippet child({ props })}
          <IconButton {...props} icon={Ellipsis} iconSize={16} {label} tip={false} />
        {/snippet}
      </Menu.Trigger>
      <Menu.Content align="end" label={name}>
        {#each menu as item (item)}
          <Menu.Item danger={item === 'remove'} onselect={(_, user) => select(item, user)}>
            {t(menuLabel(item))}
          </Menu.Item>
        {/each}
      </Menu.Content>
    </Menu.Root>
  {:else}
    <span class="size-control shrink-0" aria-hidden="true"></span>
  {/if}
</SettingRow>
