import { describe, expect, it } from 'vitest';
import { named, placeTip, tipProps, type Box } from './tip';

const view = { width: 1000, height: 700 };
const size = { width: 100, height: 26 };
const at = (x: number, y: number, width = 30, height = 30): Box => ({ x, y, width, height });

describe('what an element says of its tooltip', () => {
  it('is in attributes, without the default side and without empty keys', () => {
    expect(tipProps({ text: 'Close' })).toEqual({ 'data-tip': 'Close' });
    expect(tipProps({ text: 'Close', keys: [], side: 'bottom' })).toEqual({ 'data-tip': 'Close' });
    expect(tipProps({ text: 'Search', keys: ['Ctrl', 'K'], side: 'top' })).toEqual({
      'data-tip': 'Search',
      'data-tip-keys': 'Ctrl\nK',
      'data-tip-side': 'top',
    });
    expect(tipProps({ text: '' })).toEqual({});
    expect(tipProps({ text: 'a\nb', lines: true })).toEqual({ 'data-tip': 'a\nb', 'data-tip-lines': '' });
    expect(tipProps({ text: 'a\nb', lines: false })).toEqual({ 'data-tip': 'a\nb' });
    expect(tipProps({ text: 'Map the runtime', note: 'Working' })).toEqual({
      'data-tip': 'Map the runtime',
      'data-tip-note': 'Working',
    });
    expect(tipProps({ text: 'Map the runtime', note: '' })).toEqual({ 'data-tip': 'Map the runtime' });
  });

  it('names a mark that means something, and hides one that does not', () => {
    expect(named('Working')).toEqual({ role: 'img', 'aria-label': 'Working', 'data-tip': 'Working' });
    expect(named(undefined)).toEqual({ 'aria-hidden': 'true' });
    expect(named('')).toEqual({ 'aria-hidden': 'true' });
  });
});

describe('where a tooltip goes', () => {
  it('is centred on its side, six pixels away', () => {
    expect(placeTip(at(400, 300), size, view, 'bottom')).toEqual({ x: 365, y: 336, side: 'bottom' });
    expect(placeTip(at(400, 300), size, view, 'top')).toEqual({ x: 365, y: 268, side: 'top' });
    expect(placeTip(at(400, 300), size, view, 'left')).toEqual({ x: 294, y: 302, side: 'left' });
    expect(placeTip(at(400, 300), size, view, 'right')).toEqual({ x: 436, y: 302, side: 'right' });
  });

  it('changes to the other side when that has more room', () => {
    expect(placeTip(at(400, 660), size, view, 'bottom').side).toBe('top');
    expect(placeTip(at(400, 4), size, view, 'top').side).toBe('bottom');
    expect(placeTip(at(960, 300), size, view, 'right').side).toBe('left');
    expect(placeTip(at(4, 300), size, view, 'left').side).toBe('right');
  });

  it('keeps its side when the other has no more room', () => {
    const tall = { width: 1000, height: 60 };
    expect(placeTip(at(400, 10, 30, 30), size, tall, 'bottom').side).toBe('bottom');
  });

  it('stays inside the window, on whole pixels', () => {
    expect(placeTip(at(0, 300), size, view, 'bottom').x).toBe(8);
    expect(placeTip(at(980, 300), size, view, 'bottom').x).toBe(892);
    const odd = placeTip({ x: 400.4, y: 300.3, width: 31.7, height: 29.1 }, size, view, 'bottom');
    expect([odd.x, odd.y].every(Number.isInteger)).toBe(true);
  });
});
