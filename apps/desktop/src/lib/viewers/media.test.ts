// What the player shows of a file: times, its container, its average bitrate, the picture's size
// and a measured frame rate.

import { describe, expect, it } from 'vitest';
import { bitrate, clock, containerOf, frameRate, pictureSize, speedText } from './media';

describe('the player’s values', () => {
  it('writes times as a clock', () => {
    expect(clock(0)).toBe('0:00');
    expect(clock(63.9)).toBe('1:03');
    expect(clock(3723)).toBe('1:02:03');
    for (const none of [Number.NaN, Number.POSITIVE_INFINITY, -1]) expect(clock(none)).toBe('');
  });

  it('names the container by the extension', () => {
    expect(containerOf('intro.mp4')).toBe('MP4');
    expect(containerOf('theme.OGG')).toBe('Ogg');
    expect(containerOf('clip.mkv')).toBe('Matroska');
    expect(containerOf('sound.xyz')).toBe('XYZ');
    expect(containerOf('noext')).toBe('');
  });

  it('gives the average bitrate of what is known only', () => {
    expect(bitrate(18.4e6, 63)).toBe('2.3 Mbit/s');
    expect(bitrate(5.2e6, 221)).toBe('188 kbit/s');
    expect(bitrate(120e6, 60)).toBe('16 Mbit/s');
    expect(bitrate(1000, 0)).toBe('');
    expect(bitrate(0, 10)).toBe('');
    expect(bitrate(1000, Number.POSITIVE_INFINITY)).toBe('');
    expect(speedText(0.75)).toBe('0.75×');
  });

  it('fits the picture to the room, or shows it pixel for pixel', () => {
    const video = { w: 1920, h: 1080 };
    expect(pictureSize(video, { w: 960, h: 960 }, true)).toEqual({ w: 960, h: 540 });
    expect(pictureSize({ w: 320, h: 180 }, { w: 960, h: 960 }, true), 'a small one grows').toEqual({
      w: 960,
      h: 540,
    });
    expect(pictureSize(video, { w: 960, h: 540 }, false)).toEqual(video);
    expect(pictureSize({ w: 0, h: 0 }, { w: 960, h: 540 }, true)).toEqual({ w: 0, h: 0 });
    expect(pictureSize(video, { w: -10, h: 540 }, true)).toEqual({ w: 0, h: 0 });
  });

  it('says a frame rate once enough is measured', () => {
    expect(frameRate(5, 1)).toBeNull();
    expect(frameRate(30, 0.2)).toBeNull();
    expect(frameRate(60, 2.002)).toBe(30);
    expect(frameRate(25, 2)).toBe(12.5);
    expect(frameRate(1e6, 1)).toBeNull();
  });
});
