import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useRecitationAnswer } from '@/hooks/useRecitationAnswer';

const speech = vi.hoisted(() => ({
  start: vi.fn(),
  stop: vi.fn(),
  transcript: '',
  isListening: false,
  isSupported: true,
  error: null as string | null,
}));

vi.mock('@/hooks/useSpeech', () => ({
  useSpeech: () => ({
    start: speech.start,
    stop: speech.stop,
    transcript: speech.transcript,
    transcriptRef: { current: speech.transcript },
    isListening: speech.isListening,
    isSupported: speech.isSupported,
    permissionState: 'granted',
    error: speech.error,
    providerType: 'native',
  }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type HookValue = ReturnType<typeof useRecitationAnswer>;
const cleanups: Array<() => void> = [];

function mountRecitation(words: string[], onComplete: () => void) {
  let current: HookValue | undefined;
  const container = document.createElement('div');
  const root = createRoot(container);
  const Harness = () => {
    current = useRecitationAnswer({ words, onComplete });
    return null;
  };
  const render = () => root.render(React.createElement(Harness));
  const emit = () => {
    const options = speech.start.mock.calls.at(-1)?.[1];
    options.onRecognitionFrame({alternatives:[speech.transcript],isFinal:false});
    render();
  };
  act(() => { render(); });
  cleanups.push(() => act(() => root.unmount()));
  return {
    get current(): HookValue {
      if (!current) throw new Error('Hook did not render');
      return current;
    },
    rerender: emit,
  };
}

describe('useRecitationAnswer with hidden words', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    speech.start.mockResolvedValue(true);
    speech.stop.mockResolvedValue(undefined);
    speech.transcript = '';
    speech.isListening = false;
    speech.isSupported = true;
    speech.error = null;
  });

  afterEach(() => {
    cleanups.splice(0).forEach((cleanup) => cleanup());
    vi.useRealTimers();
  });

  it('sends the hidden words as context and completes a multi-word result without an early reveal', async () => {
    const words = ['مِهَادًا', 'وَسَعَ', 'رَبُّكَ'];
    const onComplete = vi.fn();
    const hook = mountRecitation(words, onComplete);

    await act(async () => {
      expect(await hook.current.start()).toBe(true);
    });
    expect(speech.start).toHaveBeenCalledWith('ar-SA', {
      contextualStrings: expect.arrayContaining(words),
      nextTurnHints: expect.any(Function),
      onRecognitionFrame: expect.any(Function),
    });

    await act(async () => {
      speech.transcript = 'مهادا';
      hook.rerender();
    });
    expect(hook.current.position).toBe(1);
    expect(hook.current.completed).toBe(false);
    expect(onComplete).not.toHaveBeenCalled();

    await act(async () => {
      speech.transcript = 'مهادا وسع ربك';
      hook.rerender();
    });
    expect(hook.current.position).toBe(3);
    expect(hook.current.completed).toBe(true);
    expect(hook.current.status).toBe('completed');
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it('accepts several hidden words delivered in one transcript update', async () => {
    const words = ['ٱلْحَمْدُ', 'لِلَّهِ', 'رَبِّ', 'ٱلْعَٰلَمِينَ'];
    const onComplete = vi.fn();
    const hook = mountRecitation(words, onComplete);

    await act(async () => {
      await hook.current.start();
    });
    await act(async () => {
      speech.transcript = 'الحمد لله رب العالمين';
      hook.rerender();
    });

    expect(hook.current.position).toBe(4);
    expect(hook.current.completed).toBe(true);
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it('reports an incorrect hidden answer without completing or revealing it', async () => {
    vi.useFakeTimers();
    const words = ['ٱلْحَمْدُ', 'لِلَّهِ'];
    const onComplete = vi.fn();
    const hook = mountRecitation(words, onComplete);

    await act(async () => {
      await hook.current.start();
    });
    await act(async () => {
      speech.transcript = 'كتاب';
      hook.rerender();
    });
    expect(hook.current.position).toBe(0);
    expect(onComplete).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(701);
    });
    expect(hook.current.status).toBe('try_again');
    expect(hook.current.completed).toBe(false);
    expect(onComplete).not.toHaveBeenCalled();
  });
});
