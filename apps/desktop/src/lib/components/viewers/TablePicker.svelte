<script lang="ts">
  // The sheet or table on screen, in the file's header right after its folders: a button with its
  // name (and what it is: a view, a hidden sheet, or its place among many), which opens the list of
  // them. The list is grouped (Sheets; Tables, then Views), says the rows a file counts without
  // reading them, and has a field that filters it where there are many.
  import { Button, CutText, PickList, Popover } from '@monolith/design-system';
  import { Check, Eye, EyeOff, Table } from '@monolith/design-system/icons';
  import type { DataTable } from '$lib/ipc/bindings';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { POP_WIDTH } from '@monolith/design-system/sizes';

  interface Props {
    tables: readonly DataTable[];
    current: number;
    /** "Sheets" or "Tables": the list's name. */
    label: string;
    onpick: (index: number) => void;
  }

  let { tables, current, label, onpick }: Props = $props();
  const t = i18n.t;

  /** From this many the list has a field that filters it, and the button says where the one shown is. */
  const MANY = 12;
  const GROUPS: readonly { kind: DataTable['kind']; label: MessageKey }[] = [
    { kind: 'sheet', label: 'preview.data.sheets' },
    { kind: 'table', label: 'preview.data.tables' },
    { kind: 'view', label: 'preview.data.views' },
  ];

  let open = $state(false);
  let typed = $state('');
  $effect(() => {
    if (open) typed = '';
  });

  let many = $derived(tables.length >= MANY);
  let shown = $derived(tables[current]);
  let text = $derived(typed.trim().toLocaleLowerCase());
  let groups = $derived(
    GROUPS.map(({ kind, label }) => {
      const all = tables.flatMap((table, index) => (table.kind === kind ? [{ table, index }] : []));
      const rows =
        text === '' ? all : all.filter(({ table }) => table.name.toLocaleLowerCase().includes(text));
      return { kind, label: t(label), all: all.length, rows };
    }).filter((group) => group.all > 0),
  );

  /** What the button says after the name. */
  let detail = $derived.by(() => {
    if (!shown) return '';
    if (many) return t('preview.data.place', { n: current + 1, count: tables.length });
    if (shown.kind === 'view') return t('preview.data.view');
    return shown.hidden ? t('preview.data.hidden') : '';
  });

  const iconOf = (table: DataTable) => (table.kind === 'view' ? Eye : table.hidden ? EyeOff : Table);

  /** Where what is typed is in a name: the part in 600. */
  function matchOf(name: string): [number, number][] {
    if (text === '') return [];
    const at = name.toLocaleLowerCase().indexOf(text);
    return at < 0 ? [] : [[at, at + text.length]];
  }

  function pick(index: number): void {
    open = false;
    if (index !== current) onpick(index);
  }
</script>

<Popover.Root bind:open>
  <Popover.Trigger>
    {#snippet child({ props })}
      <Button
        {...props}
        size="sm"
        variant="select"
        icon={shown ? iconOf(shown) : Table}
        chevron
        class="max-w-[min(var(--w-pick-lg),40%)] min-w-0 shrink"
        data-data-table={current}
      >
        <CutText text={shown?.name ?? ''} tip />
        {#if detail}<span class="shrink-0 text-muted">{detail}</span>{/if}
      </Button>
    {/snippet}
  </Popover.Trigger>
  <Popover.Content width={POP_WIDTH.md} {label} data-data-tables>
    <PickList.Root bind:value={typed} {label} current={String(current)}>
      {#if many}
        <PickList.Field placeholder={t('preview.data.filter')} spellcheck={false} />
      {/if}
      <PickList.List max={PickList.listPx({ rows: 9, labels: 2 })}>
        {#each groups as group (group.kind)}
          {#if group.rows.length > 0}
            <PickList.Group
              label={text === ''
                ? group.label
                : t('preview.data.groupOf', { group: group.label, n: group.rows.length, count: group.all })}
            >
              {#each group.rows as { table, index } (index)}
                <PickList.Item
                  value={String(index)}
                  label={table.name}
                  match={matchOf(table.name)}
                  icon={iconOf(table)}
                  hint={table.hidden ? t('preview.data.hidden') : undefined}
                  onselect={() => pick(index)}
                >
                  {#snippet right()}
                    {#if table.rows !== null && table.rows !== undefined}
                      <span class="tabular-nums" data-table-rows>
                        {t('viewer.rows', { count: Number(table.rows).toLocaleString('en') })}
                      </span>
                    {/if}
                    <!-- Every row keeps the check's room, so the counts end in one column. -->
                    <Check size={16} class={index === current ? 'shrink-0 text-fg' : 'invisible shrink-0'} />
                  {/snippet}
                </PickList.Item>
              {/each}
            </PickList.Group>
          {/if}
        {/each}
        <PickList.Empty />
      </PickList.List>
    </PickList.Root>
  </Popover.Content>
</Popover.Root>
