<script lang="ts">
  // A list with a page for each of its things, as AI accounts, Git profiles and Projects are.
  import { EmptyState, Input, Menu } from '@monolith/design-system';
  import DetailHead from '../DetailHead.svelte';
  import MasterDetail from '../MasterDetail.svelte';

  interface Thing {
    id: string;
    name: string;
  }

  let {
    log,
    things,
    loading = false,
    failed = null,
  }: {
    log: (what: string) => void;
    things: readonly Thing[];
    loading?: boolean;
    failed?: string | null;
  } = $props();

  let names = $state<Record<string, string>>({});
  let selected = $state<string | null>(null);
  let renaming = $state(false);
  const nameOf = (thing: Thing) => names[thing.id] ?? thing.name;
</script>

<MasterDetail
  label="Things"
  items={things}
  {selected}
  {loading}
  {failed}
  onretry={() => log('retry')}
  onselect={(id) => {
    selected = id;
    log(`select ${id}`);
  }}
  onrename={() => (renaming = true)}
  add={{ label: 'Add thing', run: () => log('add') }}
  item={(thing) => ({ label: nameOf(thing) })}
>
  {#snippet detail(thing)}
    <DetailHead
      title={nameOf(thing)}
      sub="C:\things\{thing.id}"
      mono
      bind:renaming
      rename={{
        value: nameOf(thing),
        max: 20,
        validate: (value) => (value === '' ? 'Needs a name' : value === 'taken' ? 'Taken' : null),
        save: async (value) => {
          log(`save ${value}`);
          if (value === 'locked') return 'The disk is full';
          names[thing.id] = value;
          return null;
        },
      }}
    >
      {#snippet media()}<span>M</span>{/snippet}
      {#snippet menu()}<Menu.Item onselect={() => (renaming = true)}>Rename</Menu.Item>{/snippet}
    </DetailHead>
    <Input aria-label="Of {nameOf(thing)}" />
  {/snippet}
  {#snippet empty()}<EmptyState text="No thing yet" />{/snippet}
</MasterDetail>
