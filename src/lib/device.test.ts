import { describe, it, expect } from 'vitest';
import { isPhoneDevice } from './device';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const ANDROID_PHONE = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36';
const ANDROID_TABLET = 'Mozilla/5.0 (Linux; Android 14; SM-X700) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const IPAD = 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const WINDOWS_DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const MAC_DESKTOP = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';

describe('isPhoneDevice', () => {
  it('accepts phones', () => {
    expect(isPhoneDevice(IPHONE)).toBe(true);
    expect(isPhoneDevice(ANDROID_PHONE)).toBe(true);
  });

  it('rejects tablets and desktops', () => {
    expect(isPhoneDevice(ANDROID_TABLET)).toBe(false);
    expect(isPhoneDevice(IPAD)).toBe(false);
    expect(isPhoneDevice(WINDOWS_DESKTOP)).toBe(false);
    expect(isPhoneDevice(MAC_DESKTOP)).toBe(false);
  });

  it('rejects an unknown / empty agent', () => {
    expect(isPhoneDevice('')).toBe(false);
  });
});
