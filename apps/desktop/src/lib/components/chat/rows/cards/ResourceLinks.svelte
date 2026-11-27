<script lang="ts">
  // An MCP call's resource links (W3-06b), each with its type and size. A `file:` link on a local
  // drive is a path link (it opens only when it is in the chat's roots), a web link goes through the
  // confirm dialog, anything else stays text.
  import { Pressable, Tip } from '$lib/components/ui';
  import { File as FileIcon, Globe } from '$lib/components/ui/icons';
  import { formatBytes } from '$lib/chat/composer';
  import type { ResourceLink } from '$lib/chat/cards';
  import { links as linkDialog } from '$lib/stores';
  import VisibleText from '../../../cards/VisibleText.svelte';
  import PathLink from '../../PathLink.svelte';

  let { links }: { links: ResourceLink[] } = $props();
</script>

<ul class="grid gap-1" data-resource-links={links.length}>
  {#each links as link, i (i)}
    {@const Icon = link.href ? Globe : FileIcon}
    <li class="flex min-w-0 items-center gap-2">
      <Icon size={14} class="shrink-0 text-muted" />
      <span class="min-w-0 truncate">
        {#if link.path}
          <PathLink path={link.path} text={link.title ?? link.name} />
        {:else if link.href}
          {@const href = link.href}
          <Tip text={href}>
            {#snippet children({ props })}
              <Pressable
                {...props}
                class="max-w-full truncate text-left underline decoration-muted underline-offset-3"
                onclick={() => linkDialog.request(href)}
              >
                <VisibleText text={link.title ?? link.name} />
              </Pressable>
            {/snippet}
          </Tip>
        {:else}
          <Tip text={link.uri}>
            {#snippet children({ props })}
              <span {...props}><VisibleText text={link.title ?? link.name} /></span>
            {/snippet}
          </Tip>
        {/if}
      </span>
      <span class="shrink-0 text-faint tabular-nums">
        {[link.mimeType, link.size !== null ? formatBytes(link.size) : null].filter(Boolean).join(', ')}
      </span>
    </li>
  {/each}
</ul>
