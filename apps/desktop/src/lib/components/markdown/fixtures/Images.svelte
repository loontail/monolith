<script lang="ts">
  // Tests only: a Markdown text under a view's resolver of images (images.ts), as a chat gives it.
  import Markdown from '../Markdown.svelte';
  import { setMarkdownImages, type MarkdownImages } from '../images';

  let { text, images }: { text: string; images: MarkdownImages } = $props();
  // svelte-ignore state_referenced_locally
  setMarkdownImages(images);
</script>

<Markdown {text} />
