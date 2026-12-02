<script lang="ts">
  // A file's name and the folders it is in, as a header shows them (a file's tab, the Git tab's
  // file): the name stays whole while the folders give way, the first ones first, each one whole,
  // to "…" ("… › modules › packages", the nearest folder last), then "…" too; only with no folder
  // left is the name cut. Each folder shows itself in the Files panel; "…" says the ones it stands
  // for. The room is what this takes and what the header has to spare (`[data-header-room]`
  // beside it), however narrow the header is: what gives way is measured, never guessed from a
  // width. A folder that is no steps (a picked file's) is one text, cut on the left.
  import type { Snippet } from 'svelte';
  import { CutText, Pressable, Tip } from '$lib/components/ui';
  import { ChevronRight } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { Crumb } from '$lib/workspace/fileFacts';

  interface Props {
    /** The name as the header shows it. */
    title: Snippet;
    /** Its words, as they show: what the name needs is measured from them. */
    text: string;
    /** The folders, as they show. */
    crumbs: readonly Crumb[];
    /** With no folders: the folder, as one text; empty for a file with none. */
    folder: string;
    onreveal: (path: string) => void;
    /** On the folders. */
    [data: `data-${string}`]: unknown;
  }

  let { title, text, crumbs, folder, onreveal, ...rest }: Props = $props();
  const t = i18n.t;

  let box: HTMLElement | undefined = $state();
  let ruler: HTMLElement | undefined = $state();
  /** How many folders, from the first, "…" stands for; one more than there are: no "…" either. */
  let hidden = $state(0);
  let shown = $derived(crumbs.slice(Math.min(hidden, crumbs.length)));
  let gone = $derived(crumbs.slice(0, Math.min(hidden, crumbs.length)));

  /** The fewest first folders to leave out so that the rest and the whole name have room. */
  function fit(): void {
    if (!box || !ruler || crumbs.length === 0) {
      hidden = 0;
      return;
    }
    const spare = box.parentElement?.querySelector<HTMLElement>(':scope > [data-header-room]');
    const room = box.clientWidth + (spare?.clientWidth ?? 0);
    const gap = Number.parseFloat(getComputedStyle(box).columnGap) || 0;
    const width = (el: Element | null) => el?.getBoundingClientRect().width ?? 0;
    const free = room - width(ruler.querySelector('[data-ruler="name"]')) - gap;
    const more = width(ruler.querySelector('[data-ruler="more"]'));
    const step = width(ruler.querySelector('[data-ruler="step"]'));
    const each = [...ruler.querySelectorAll('[data-ruler="crumb"]')].map(width);
    const n = each.length;
    // Past the last folder nothing is left, "…" neither, nor the gap before it: the name has the
    // whole room. That room stays as it was, as the header's spare room takes what "…" gives up.
    const need = (k: number) =>
      k > n
        ? 0
        : k === n
          ? more
          : (k > 0 ? more + step : 0) + each.slice(k).reduce((a, b) => a + b, 0) + (n - k - 1) * step;
    let k = 0;
    while (k <= n && need(k) > free + 0.5) k++;
    hidden = k;
  }

  $effect(() => {
    void [crumbs, text];
    const [own, measured] = [box, ruler];
    if (!own || !measured) return;
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(own);
    watch.observe(measured);
    const spare = own.parentElement?.querySelector<HTMLElement>(':scope > [data-header-room]');
    if (spare) watch.observe(spare);
    return () => watch.disconnect();
  });
</script>

{#snippet step()}<ChevronRight
    size={12}
    class="mx-px inline-block align-[-1px] text-faint"
    aria-hidden="true"
  />{/snippet}

<span bind:this={box} class="relative flex min-w-0 shrink-[999] items-center gap-2.5" data-file-crumbs>
  <!-- Beside a folder that gives way the name does not shrink by a hair of it: it is cut only where
       it alone is too long. -->
  <span class={['flex min-w-0', crumbs.length === 0 && folder && 'max-w-full shrink-0']}>
    {@render title()}
  </span>
  {#if crumbs.length === 0 && folder}
    <!-- Cut on the left, where it says least; its text keeps its own order. -->
    <CutText text={folder} at="start" tip class="text-muted" {...rest} />
  {:else if crumbs.length > 0 && hidden <= crumbs.length}
    <span class="shrink-0 whitespace-nowrap text-muted" {...rest}>
      {#if gone.length > 0}
        <Tip text={gone.map((c) => c.name).join(' › ')}>
          {#snippet children({ props })}
            <span {...props} class="px-0.5 text-faint" data-file-crumbs-more={gone.length}>…</span>
          {/snippet}
        </Tip>{#if shown.length > 0}{@render step()}{/if}
      {/if}{#each shown as crumb, i (crumb.path)}{#if i > 0}{@render step()}{/if}<Pressable
          class="rounded-xs px-0.5 text-muted over:text-fg over:underline"
          aria-label={t('file.crumb.show', { folder: crumb.name })}
          onclick={() => onreveal(crumb.path)}
          data-file-crumb={crumb.path}
        >
          {crumb.name}
        </Pressable>{/each}
    </span>
  {/if}
  <!-- What each part needs, measured where nothing shows. -->
  <span bind:this={ruler} class="invisible absolute top-0 left-0 h-0 w-0 overflow-hidden" aria-hidden="true">
    <span class="flex w-max whitespace-nowrap">
      <span class="font-semibold" data-ruler="name">{text}</span>
      <span class="px-0.5" data-ruler="more">…</span>
      <span class="inline-flex" data-ruler="step">{@render step()}</span>
      {#each crumbs as crumb (crumb.path)}<span class="px-0.5" data-ruler="crumb">{crumb.name}</span>{/each}
    </span>
  </span>
</span>
