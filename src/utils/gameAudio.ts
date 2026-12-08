/**
 * Zero-dependency Web Audio API Game SFX & Haptic Feedback Engine
 * Generates crisp arcade/RPG sound effects without external audio files.
 */

const SOUND_MUTED_KEY = 'runquest-sfx-muted';

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (isSoundMuted()) return null;

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;

  if (!AudioCtx) return null;

  if (!sharedAudioCtx) {
    sharedAudioCtx = new AudioCtx();
  }
  if (sharedAudioCtx.state === 'suspended') {
    void sharedAudioCtx.resume().catch(() => undefined);
  }
  return sharedAudioCtx;
}

export function isSoundMuted(): boolean {
  if (typeof window === 'undefined') return false;
  return window.localStorage.getItem(SOUND_MUTED_KEY) === 'true';
}

export function setSoundMuted(muted: boolean): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(SOUND_MUTED_KEY, muted ? 'true' : 'false');
}

export function triggerHaptic(pattern: number | number[] = 25): void {
  if (typeof window !== 'undefined' && 'vibrate' in navigator) {
    try {
      navigator.vibrate(pattern);
    } catch {
      // Ignore unsupported environments
    }
  }
}

function playTone(
  ctx: AudioContext,
  freq: number,
  startOffset: number,
  duration: number,
  type: OscillatorType = 'sine',
  peakGain = 0.12,
  endFreq?: number
): void {
  const now = ctx.currentTime + startOffset;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  if (endFreq !== undefined) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + duration);
  }

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(peakGain, now + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.start(now);
  osc.stop(now + duration + 0.02);
}

/** Crisp button tap / character poke sound */
export function playTapSfx(): void {
  triggerHaptic(18);
  const ctx = getAudioContext();
  if (!ctx) return;
  playTone(ctx, 520, 0, 0.08, 'triangle', 0.1, 780);
}

/** Character interaction bounce + friendly chime */
export function playCharacterPokeSfx(): void {
  triggerHaptic([20, 30, 25]);
  const ctx = getAudioContext();
  if (!ctx) return;
  playTone(ctx, 587.33, 0, 0.09, 'sine', 0.11); // D5
  playTone(ctx, 880, 0.06, 0.14, 'triangle', 0.1); // A5
}

/** High-five energetic pop + rising sparkle */
export function playHighFiveSfx(): void {
  triggerHaptic([30, 25, 45]);
  const ctx = getAudioContext();
  if (!ctx) return;
  playTone(ctx, 320, 0, 0.07, 'square', 0.08, 640);
  playTone(ctx, 659.25, 0.05, 0.11, 'triangle', 0.12); // E5
  playTone(ctx, 987.77, 0.12, 0.18, 'sine', 0.12); // B5
}

/** Uplifting cheer / stretch chime */
export function playCheerSfx(): void {
  triggerHaptic(25);
  const ctx = getAudioContext();
  if (!ctx) return;
  playTone(ctx, 523.25, 0, 0.09, 'triangle', 0.1); // C5
  playTone(ctx, 659.25, 0.07, 0.09, 'triangle', 0.1); // E5
  playTone(ctx, 783.99, 0.14, 0.16, 'sine', 0.11); // G5
}

/** Squad / Runner ready power-up sound */
export function playReadySfx(): void {
  triggerHaptic([25, 30, 50]);
  const ctx = getAudioContext();
  if (!ctx) return;
  playTone(ctx, 440, 0, 0.08, 'sawtooth', 0.06); // A4
  playTone(ctx, 554.37, 0.06, 0.08, 'triangle', 0.09); // C#5
  playTone(ctx, 659.25, 0.12, 0.1, 'triangle', 0.1); // E5
  playTone(ctx, 880, 0.19, 0.24, 'sine', 0.13); // A5
}

/** Arcade 3-2-1-GO countdown beep */
export function playCountdownBeep(step: 3 | 2 | 1 | 'GO'): void {
  triggerHaptic(step === 'GO' ? [40, 30, 70] : 25);
  const ctx = getAudioContext();
  if (!ctx) return;
  if (step === 'GO') {
    playTone(ctx, 523.25, 0, 0.12, 'triangle', 0.12); // C5
    playTone(ctx, 783.99, 0.05, 0.16, 'triangle', 0.13); // G5
    playTone(ctx, 1046.5, 0.1, 0.28, 'sine', 0.14); // C6
    return;
  }
  const freq = step === 1 ? 659.25 : 440;
  playTone(ctx, freq, 0, 0.14, 'triangle', 0.11);
}

/** Treasure / Loot box opening arpeggio */
export function playLootBoxOpenSfx(): void {
  triggerHaptic([30, 25, 35, 25, 60]);
  const ctx = getAudioContext();
  if (!ctx) return;
  playTone(ctx, 523.25, 0, 0.09, 'triangle', 0.11); // C5
  playTone(ctx, 659.25, 0.07, 0.09, 'triangle', 0.11); // E5
  playTone(ctx, 783.99, 0.14, 0.1, 'triangle', 0.12); // G5
  playTone(ctx, 1046.5, 0.21, 0.14, 'sine', 0.13); // C6
  playTone(ctx, 1318.51, 0.3, 0.24, 'sine', 0.12); // E6
}

/** RPG Level-Up celebration fanfare */
export function playLevelUpFanfare(): void {
  triggerHaptic([40, 30, 40, 30, 90]);
  const ctx = getAudioContext();
  if (!ctx) return;
  playTone(ctx, 523.25, 0, 0.1, 'triangle', 0.12); // C5
  playTone(ctx, 659.25, 0.1, 0.1, 'triangle', 0.12); // E5
  playTone(ctx, 783.99, 0.2, 0.12, 'triangle', 0.13); // G5
  playTone(ctx, 1046.5, 0.32, 0.35, 'sine', 0.15); // C6
}
