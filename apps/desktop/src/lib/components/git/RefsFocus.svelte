<script lang="ts">
  // The foot of the Filters popover while branches are in Solo or hidden in the graph: what filters
  // it and how to undo it, in one line. Its mark (Solo in the accent's ink, Hidden muted), its word
  // (what it does in its tooltip), each branch as a chip whose × takes it out, and Show all at the
  // end. Chips that do not fit go on to a second line; a long name is cut.
  import { Button, CutText, IconButton } from '$lib/components/ui';
  import { EyeOff, Focus, X } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { focusNameOf, withoutOf } from '$lib/git/solo';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';

  let { repo, class: className }: { repo: RepoState; class?: string } = $props();
  const t = i18n.t;

  let focus = $derived(repo.focus);
</script>

{#if focus}
  {@const solo = focus.mode === 'solo'}
  <div
    class={cn('flex min-h-9 shrink-0 items-start gap-2 py-1 pr-0.5 pl-2 glass:pl-2', className)}
    data-git-refs-focus={focus.mode}
  >
    <!-- Its mark and word on the first line's middle, as the chips' and Show all's. -->
    <span
      class="flex h-7 shrink-0 items-center gap-2 text-row font-medium"
      data-tip={t(solo ? 'git.ref.focusSoloTip' : 'git.ref.focusHideTip')}
    >
      {#if solo}<Focus size={16} class="text-accent-text" />{:else}<EyeOff
          size={16}
          class="text-muted"
        />{/if}
      {t(solo ? 'git.ref.focusSolo' : 'git.ref.focusHide')}
    </span>
    <span class="flex min-w-0 flex-1 flex-wrap items-center gap-1 py-0.5" data-git-refs-focus-names>
      {#each focus.names as name (name)}
        {@const words = visibleText(focusNameOf(name))}
        <span
          class="inline-flex h-6 max-w-[180px] min-w-0 items-center gap-0.5 rounded-xs border border-line pr-0.5 pl-2 text-label glass:border-0 glass:inset-ring glass:inset-ring-line"
          data-git-refs-focus-name={name}
        >
          <CutText text={words} tip class="min-w-0" />
          <IconButton
            icon={X}
            label={t('git.ref.focusOut', { name: words })}
            size="xs"
            corner="2xs"
            onclick={() => (repo.focus = withoutOf(repo.focus, name))}
          />
        </span>
      {/each}
    </span>
    <Button size="sm" variant="ghost" class="mt-px" onclick={() => (repo.focus = null)} data-git-refs-all>
      {t('git.solo.showAll')}
    </Button>
  </div>
{/if}
