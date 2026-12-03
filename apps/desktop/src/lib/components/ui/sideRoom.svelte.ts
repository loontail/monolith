// A part of a view that stands as an island of its own beside the island the view is: a document's
// outline, an archive's tree, the bytes' inspector, a list beside the thing chosen in it. The part
// asks for it (IslandSide); an island that may be split (`Island` with `split`) draws it, as wide as
// the part says, with the frame between the two its edge, and the view's own island beside it. Only
// one part of a view stands so; another, or one in an island that is not split (the Git tab's
// graph), stands in its view as a column with a line beside it.

import { getContext, setContext, type Snippet } from 'svelte';

/** The edge of a side island: the frame between it and the view's island, which sizes it. */
export interface SideEdge {
  /** What the edge is called, to the keys and a screen reader. */
  label: string;
  min: number;
  /** The most it ever takes, whatever the room. */
  most: number;
  default: number;
  onchange?: (width: number) => void;
  /** Let go: the width to keep. */
  onend?: (width: number) => void;
  /** A double click: the width its view gives it. */
  onreset?: () => void;
  /** The edge's own data attributes (`data-pane-edge`). */
  data?: Record<string, string>;
}

/** What a part asks of the island it stands in. */
export interface SideRequest {
  /** The side of the view's island it stands on. */
  readonly at: 'start' | 'end';
  /** The least room the view's island keeps beside it, px. */
  readonly rest: number;
  /** Its width, given the most the room leaves it. */
  width(max: number): number;
  readonly edge: SideEdge;
  /** What it holds, as it draws it. */
  readonly body: Snippet;
}

/** An island that may be split: the part that stands beside it, and its own width. */
export class IslandRoom {
  side = $state.raw<SideRequest | null>(null);
  width = $state(0);
}

const KEY = Symbol('island-room');

/** An island's room for a side, or none where it is not split: what is under it sees it. */
export const provideIslandRoom = (room: IslandRoom | undefined): void => {
  setContext(KEY, room);
};

/** The room of the island a part stands in, where that island may be split. */
export const islandRoom = (): IslandRoom | undefined => getContext<IslandRoom | undefined>(KEY);
