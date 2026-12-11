<script lang="ts">
  // A panel's body with sections (sections.dom.test.ts): a group of rows with an action, a folded
  // one, one that fills, and a field's card that is no section.
  import CardList from '../CardList.svelte';
  import PanelBody from '../PanelBody.svelte';

  let { sections = true }: { sections?: boolean } = $props();
</script>

<PanelBody {sections}>
  <CardList label="Not staged" data-group="rows">
    {#snippet action()}<button type="button" data-head-action>Stage all</button>{/snippet}
    <div data-row>a.rs</div>
    <div data-row>b.rs</div>
  </CardList>
  <CardList label="Skills" fold open={false} data-group="folded">
    <div data-row>pdf</div>
  </CardList>
  <CardList label="Files" fill={76} data-group="fills">
    <div class="min-h-0 overflow-y-auto" data-fill>
      <div data-row>c.rs</div>
    </div>
  </CardList>
  <CardList label="Commit" section={false} data-group="field">
    <textarea data-bare></textarea>
  </CardList>
</PanelBody>
