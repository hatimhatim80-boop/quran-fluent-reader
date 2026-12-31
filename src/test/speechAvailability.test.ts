import { beforeEach, describe, expect, it, vi } from 'vitest';

const cap = vi.hoisted(() => ({
  native: true,
  registered: true,
  available: vi.fn(),
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: () => cap.native,
    getPlatform: () => (cap.native ? 'android' : 'web'),
    isPluginAvailable: () => cap.registered,
  },
  registerPlugin: () => ({ available: cap.available }),
}));

async function load() {
  vi.resetModules();
  return import('@/services/speechRecognition');
}

describe('recitation engine availability', () => {
  beforeEach(() => {
    cap.native = true;
    cap.registered = true;
    cap.available.mockReset();
  });

  it('uses the native engine inside the Android app even before any support probe finished', async () => {
    cap.available.mockResolvedValue({ available: true, sdk: 34 });
    const { getSpeechProvider } = await load();
    const provider = await getSpeechProvider();
    expect(provider.id).toBe('native');
    expect(cap.available).not.toHaveBeenCalled();
    expect(await provider.isAvailable()).toBe(true);
  });

  it('explains an unregistered native engine instead of hiding recitation', async () => {
    cap.registered = false;
    cap.available.mockRejectedValue(new Error('"NoorSpeech" plugin is not implemented on android'));
    const { getSpeechProvider, describeSpeechUnavailable } = await load();
    const provider = await getSpeechProvider();
    expect(provider.id).toBe('native');
    expect(await provider.isAvailable()).toBe(false);
    const reason = describeSpeechUnavailable(provider);
    expect(reason).toContain('غير مسجّل');
    expect(reason).toContain('not implemented');
  });

  it('explains a phone without a speech recognition service', async () => {
    cap.available.mockResolvedValue({ available: false, sdk: 30 });
    const { getSpeechProvider, describeSpeechUnavailable } = await load();
    const provider = await getSpeechProvider();
    expect(await provider.isAvailable()).toBe(false);
    expect(describeSpeechUnavailable(provider)).toContain('available=false');
  });

  it('asks the engine again on the next tap after a failed attempt', async () => {
    cap.available.mockResolvedValueOnce({ available: false, sdk: 30 }).mockResolvedValueOnce({ available: true, sdk: 30 });
    const { getSpeechProvider } = await load();
    const provider = await getSpeechProvider();
    expect(await provider.isAvailable()).toBe(false);
    expect(await (await getSpeechProvider()).isAvailable()).toBe(true);
  });

  it('reports an unsupported browser with a reason', async () => {
    cap.native = false;
    const { getSpeechProvider, describeSpeechUnavailable } = await load();
    const provider = await getSpeechProvider();
    expect(provider.id).toBe('none');
    expect(describeSpeechUnavailable(provider)).toContain('غير مدعوم');
  });
});
