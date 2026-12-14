<script lang="ts">
  // The rows of a profile menu: it only picks, each row with its ring of 20, the menu's place for a mark. Rich, 322 wide, with the
  // name and e-mail under each profile; compact, 230 wide, with the label alone, and a second line
  // only where the current one is not as written. The current row has the check;
  // picking it again writes it again. `own` ends the list with Git's own settings.
  import { Menu } from '@monolith/design-system';
  import type { MenuRow } from '$lib/git-profiles/model';
  import GitProfileMark from './GitProfileMark.svelte';

  interface Props {
    form: 'rich' | 'compact';
    rows: readonly MenuRow[];
    current: string | null;
    onpick: (value: string) => void;
    /** The words over the rows: "Commit and push as". */
    head?: string;
    /** The last row, under a line. */
    add?: { label: string; run: () => void };
    /** The last pick, under a line: the repository's own settings (value `own`). */
    own?: string;
  }

  let { form, rows, current, onpick, head, add, own }: Props = $props();
</script>

{#if head}<Menu.Label>{head}</Menu.Label>{/if}
<Menu.Picks value={current} label={head}>
  {#each rows as row (row.value)}
    <Menu.Pick
      value={row.value}
      detail={form === 'rich' || row.tone !== 'faint' ? row.detail : undefined}
      tone={row.tone}
      onselect={() => onpick(row.value)}
    >
      {#snippet leading()}
        <GitProfileMark
          letters={row.letters}
          color={row.color}
          email={row.email}
          photo={row.photo}
          size={20}
        />
      {/snippet}
      {row.label}
    </Menu.Pick>
  {/each}
  {#if own}
    {#if rows.length > 0}<Menu.Divider />{/if}
    <Menu.Pick value="own" onselect={() => onpick('own')}>{own}</Menu.Pick>
  {/if}
</Menu.Picks>
{#if add}<Menu.Add lead={20} onselect={add.run}>{add.label}</Menu.Add>{/if}
