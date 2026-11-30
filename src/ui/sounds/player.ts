/**
 * Alarm sounds through Web Audio, synthesised (no audio files). Sound is set
 * per window, so a second monitor does not double it: on by default in the
 * main window, off in windows opened with "New window". Browsers only start
 * audio after a click or key press, so the first gesture unlocks it.
 */
import type { Cue } from './cues';

const ENABLED_KEY = 'unit2.sound';
const VOLUME_KEY = 'unit2.sound.volume';

function read(storage: () => Storage, key: string): string | null {
  try {
    return storage().getItem(key);
  } catch {
    return null;
  }
}
function write(storage: () => Storage, key: string, value: string): void {
  try {
    storage().setItem(key, value);
  } catch {
    /* storage unavailable */
  }
}

export class SoundPlayer {
  enabled: boolean;
  /** 0..1, shared by all windows. */
  volume: number;
  private ac: AudioContext | undefined;
  private master: GainNode | undefined;

  constructor(opts: { secondaryWindow: boolean }) {
    const saved = read(() => sessionStorage, ENABLED_KEY);
    this.enabled = saved === null ? !opts.secondaryWindow : saved === '1';
    const v = Number(read(() => localStorage, VOLUME_KEY));
    this.volume = read(() => localStorage, VOLUME_KEY) !== null && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.6;
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    write(() => sessionStorage, ENABLED_KEY, on ? '1' : '0');
    if (on) this.unlock();
  }

  setVolume(v: number): void {
    this.volume = Math.min(1, Math.max(0, v));
    write(() => localStorage, VOLUME_KEY, String(this.volume));
    if (this.master) this.master.gain.value = this.volume;
  }

  /** Call from a user gesture: creates or resumes the audio context. */
  unlock(): void {
    if (!this.enabled) return;
    const ac = this.context();
    if (ac && ac.state === 'suspended') void ac.resume();
  }

  /** Whether sound can play right now (enabled and unlocked by a gesture). */
  get ready(): boolean {
    return this.enabled && this.ac?.state === 'running';
  }

  play(cues: Cue[]): void {
    if (!this.ready || !cues.length) return;
    const ac = this.ac!;
    let t = ac.currentTime + 0.02;
    // Urgent sounds first; a cue played in the same instant waits for the one before it.
    for (const cue of [...cues].sort((a, b) => PRIORITY[a] - PRIORITY[b])) t += SOUNDS[cue](ac, this.master!, t) + 0.08;
  }

  /** Play one cue on demand (the volume test button). */
  preview(cue: Cue): void {
    this.unlock();
    setTimeout(() => this.play([cue]), 50);
  }

  dispose(): void {
    void this.ac?.close();
    this.ac = undefined;
    this.master = undefined;
  }

  private context(): AudioContext | undefined {
    if (!this.ac) {
      try {
        this.ac = new AudioContext();
        this.master = this.ac.createGain();
        this.master.gain.value = this.volume;
        this.master.connect(this.ac.destination);
      } catch {
        return undefined;
      }
    }
    return this.ac;
  }
}

const PRIORITY: Record<Cue, number> = { trip: 0, si: 1, warning: 2, alert: 3, ringback: 4 };

/** One enveloped oscillator note; returns nothing (scheduling only). */
function note(ac: AudioContext, out: AudioNode, type: OscillatorType, f0: number, f1: number, t: number, dur: number, level: number): void {
  const osc = ac.createOscillator();
  const g = ac.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(f0, t);
  if (f1 !== f0) osc.frequency.linearRampToValueAtTime(f1, t + dur);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(level, t + 0.01);
  g.gain.setValueAtTime(level, t + dur - 0.03);
  g.gain.linearRampToValueAtTime(0, t + dur);
  osc.connect(g).connect(out);
  osc.start(t);
  osc.stop(t + dur + 0.02);
}

/** Each sound schedules itself at time t and returns its duration in seconds. */
const SOUNDS: Record<Cue, (ac: AudioContext, out: AudioNode, t: number) => number> = {
  // Annunciator chime: high-low, twice.
  alert(ac, out, t) {
    [880, 660, 880, 660].forEach((f, i) => note(ac, out, 'square', f, f, t + i * 0.18, 0.15, 0.09));
    return 0.72;
  },
  // Ringback: one soft low tone.
  ringback(ac, out, t) {
    note(ac, out, 'sine', 523, 523, t, 0.35, 0.18);
    return 0.35;
  },
  // Reactor trip klaxon: three harsh falling blasts.
  trip(ac, out, t) {
    for (let i = 0; i < 3; i++) {
      note(ac, out, 'sawtooth', 240, 190, t + i * 0.55, 0.45, 0.16);
      note(ac, out, 'sawtooth', 361, 286, t + i * 0.55, 0.45, 0.08);
    }
    return 1.6;
  },
  // Safety injection: two rising whoops.
  si(ac, out, t) {
    note(ac, out, 'triangle', 380, 950, t, 0.6, 0.2);
    note(ac, out, 'triangle', 380, 950, t + 0.7, 0.6, 0.2);
    return 1.3;
  },
  // Advisor warning: two short high pips.
  warning(ac, out, t) {
    note(ac, out, 'sine', 1320, 1320, t, 0.08, 0.16);
    note(ac, out, 'sine', 1320, 1320, t + 0.14, 0.08, 0.16);
    return 0.22;
  },
};
