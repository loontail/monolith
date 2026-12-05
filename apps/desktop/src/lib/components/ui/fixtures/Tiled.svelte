<script lang="ts">
  // A panel's body with tiles (tiles.dom.test.ts): a group of rows with an action, a folded one, one
  // that fills, and a field's card that is no tile.
  import CardList from '../CardList.svelte';
  import PanelBody from '../PanelBody.svelte';

  let { tiles = true }: { tiles?: boolean } = $props();
</script>

<PanelBody {tiles}>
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
  <CardList label="Commit" tile={false} data-group="field">
    <textarea data-bare></textarea>
  </CardList>
</PanelBody>
