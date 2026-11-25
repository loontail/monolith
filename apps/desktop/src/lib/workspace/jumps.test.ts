// Back and forward through the places the user jumped between.

import { describe, expect, it } from 'vitest';
import type { TabTarget } from '$lib/layout/strip';
import { Jumps, MAX_PLACES, type Place } from './jumps';

const target = (path: string): TabTarget => ({
  scope: { kind: 'project', id: 'p1' },
  base: 'C:\\src\\p1',
  path,
});
const at = (path: string, line: number): Place => ({ target: target(path), line });

function make() {
  const state = { here: null as Place | null };
  const gone: string[] = [];
  const jumps = new Jumps({
    here: () => state.here,
    go: (place) => {
      gone.push(`${place.target.path}:${place.line}`);
      state.here = place;
    },
  });
  /** The user jumps, and is there. */
  const jump = (place: Place) => {
    jumps.record(place);
    state.here = place;
  };
  return { jumps, jump, gone, state };
}

describe('jumps', () => {
  it('go back through where the user was, and forward again', () => {
    const { jumps, jump, gone, state } = make();
    state.here = at('a.rs', 10);
    jump(at('b.rs', 200));
    jump(at('c.rs', 30));
    expect([jumps.back(), jumps.back(), jumps.back()]).toEqual([true, true, false]);
    expect(gone).toEqual(['b.rs:200', 'a.rs:10']);
    expect([jumps.forward(), jumps.forward(), jumps.forward()]).toEqual([true, true, false]);
    expect(gone.slice(2)).toEqual(['b.rs:200', 'c.rs:30']);
  });

  it('lead back to the last place first when the user went on from it', () => {
    const { jumps, jump, gone, state } = make();
    state.here = at('a.rs', 1);
    jump(at('a.rs', 100));
    state.here = at('a.rs', 300);
    jumps.back();
    jumps.back();
    expect(gone).toEqual(['a.rs:100', 'a.rs:1']);
    jumps.forward();
    jumps.forward();
    expect(gone.slice(2)).toEqual(['a.rs:100', 'a.rs:300']);
  });

  it('forget what lay ahead when the user jumps elsewhere', () => {
    const { jumps, jump, gone, state } = make();
    state.here = at('a.rs', 1);
    jump(at('b.rs', 50));
    jumps.back();
    jump(at('c.rs', 7));
    expect(jumps.forward()).toBe(false);
    jumps.back();
    expect(gone).toEqual(['a.rs:1', 'a.rs:1']);
  });

  it('count places beside each other as one, whatever the case of the path', () => {
    const { jumps, state } = make();
    state.here = at('a.rs', 10);
    jumps.record(at('A.RS', 12));
    expect(jumps.size).toBe(1);
    jumps.record(at('a.rs', 40));
    expect(jumps.size).toBe(2);
  });

  it('keep the last 50 places', () => {
    const { jumps, jump } = make();
    for (let n = 1; n <= 80; n++) jump(at('a.rs', n * 10));
    expect(jumps.size).toBe(MAX_PLACES);
    let steps = 0;
    while (jumps.back()) steps++;
    expect(steps).toBe(MAX_PLACES - 1);
  });

  it('mark where a definition was asked for', () => {
    const { jumps, gone, state } = make();
    state.here = at('a.rs', 10);
    jumps.mark();
    // The server's answer was somewhere else.
    state.here = at('lib.rs', 900);
    jumps.back();
    expect(gone).toEqual(['a.rs:10']);
    jumps.forward();
    expect(gone.at(-1)).toBe('lib.rs:900');
  });

  it('are none before the first one', () => {
    const { jumps } = make();
    expect([jumps.back(), jumps.forward()]).toEqual([false, false]);
    jumps.mark();
    expect(jumps.size).toBe(0);
  });
});
