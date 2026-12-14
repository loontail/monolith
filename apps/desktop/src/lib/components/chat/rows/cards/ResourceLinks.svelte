<script lang="ts">
  // An MCP call's resource links, each with its type and size. A `file:` link on a local
  // drive is a path link (it opens only when it is in the chat's roots), a web link goes through the
  // confirm dialog, anything else stays text.
  import { Pressable, Tip } from '@monolith/design-system';
  import { File as FileIcon, FileTypeIcon, Globe } from '@monolith/design-system/icons';
  import { formatBytes } from '$lib/chat/composer';
  import type { ResourceLink } from '$lib/chat/cards';
  import { baseName } from '$lib/chat/tools';
  import { links as linkDialog } from '$lib/stores';
  import VisibleCut from '../../../cards/VisibleCut.svelte';
  import PathLink from '../../PathLink.svelte';

  let { links }: { links: ResourceLink[] } = $props();
</script>

<ul class="grid gap-1" data-resource-links={links.length}>
  {#each links as link, i (i)}
    {@const Icon = link.href ? Globe : FileIcon}
    <li class="flex min-w-0 items-center gap-2">
      {#if link.path}
        <FileTypeIcon name={baseName(link.path)} />
      {:else}
        <Icon size={16} class="shrink-0 text-muted" />
      {/if}
      {#if link.path}
        <PathLink path={link.path} text={link.title ?? link.name} cut />
      {:else if link.href}
        {@const href = link.href}
        <Tip text={href}>
          {#snippet children({ props })}
            <Pressable
              {...props}
              class="link min-w-0 rounded-xs text-left"
              onclick={() => linkDialog.request(href)}
            >
              <VisibleCut text={link.title ?? link.name} />
            </Pressable>
          {/snippet}
        </Tip>
      {:else}
        <Tip text={link.uri}>
          {#snippet children({ props })}
            <VisibleCut {...props} text={link.title ?? link.name} />
          {/snippet}
        </Tip>
      {/if}
      <span class="shrink-0 text-faint tabular-nums">
        {[link.mimeType, link.size !== null ? formatBytes(link.size) : null].filter(Boolean).join(', ')}
      </span>
    </li>
  {/each}
</ul>
