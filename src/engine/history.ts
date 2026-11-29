/**
 * Multi-resolution trend history. Each tier samples every recorded channel at a
 * fixed simulated-time interval into a ring buffer, so we can show both the last
 * few minutes in detail and the last couple of days (xenon transients) cheaply.
 */

export interface TierConfig {
  name: string;
  /** Sample interval, simulated seconds. */
  interval: number;
  /** Number of samples retained. */
  capacity: number;
}

export const DEFAULT_TIERS: readonly TierConfig[] = [
  { name: 'fine', interval: 1, capacity: 3600 }, // 1 h at 1 s
  { name: 'coarse', interval: 30, capacity: 5760 }, // 48 h at 30 s
];

export interface Series {
  tier: string;
  /** Simulated time of each sample, seconds, oldest first. */
  time: number[];
  /** Values per channel, aligned with `time`. NaN where a channel had no value. */
  values: Record<string, number[]>;
}

class RingBuffer {
  private readonly data: Float64Array;
  private head = 0; // next write index
  size = 0;

  constructor(readonly capacity: number) {
    this.data = new Float64Array(capacity);
  }

  push(v: number): void {
    this.data[this.head] = v;
    this.head = (this.head + 1) % this.capacity;
    if (this.size < this.capacity) this.size++;
  }

  /** Oldest-first copy of the last `count` samples. */
  toArray(count = this.size): number[] {
    const n = Math.min(count, this.size);
    const out = new Array<number>(n);
    const start = (this.head - n + this.capacity) % this.capacity;
    for (let i = 0; i < n; i++) out[i] = this.data[(start + i) % this.capacity]!;
    return out;
  }

  clear(): void {
    this.head = 0;
    this.size = 0;
  }
}

class Tier {
  readonly time: RingBuffer;
  readonly channels = new Map<string, RingBuffer>();
  nextSample = 0;

  constructor(
    readonly config: TierConfig,
    channelIds: readonly string[],
  ) {
    this.time = new RingBuffer(config.capacity);
    for (const id of channelIds) this.channels.set(id, new RingBuffer(config.capacity));
  }
}

export class History {
  private readonly tiers: Tier[];

  constructor(
    readonly channelIds: readonly string[],
    tiers: readonly TierConfig[] = DEFAULT_TIERS,
  ) {
    this.tiers = tiers.map((t) => new Tier(t, channelIds));
  }

  /** Offer a sample; each tier records it only when its interval has elapsed. */
  record(simTime: number, read: (id: string) => number | undefined): void {
    for (const tier of this.tiers) {
      if (simTime + 1e-9 < tier.nextSample) continue;
      tier.time.push(simTime);
      for (const [id, buf] of tier.channels) {
        const v = read(id);
        buf.push(v === undefined ? NaN : v);
      }
      // Align to the interval grid so sampling stays regular after resets or jumps.
      tier.nextSample = (Math.floor(simTime / tier.config.interval + 1e-9) + 1) * tier.config.interval;
    }
  }

  clear(): void {
    for (const tier of this.tiers) {
      tier.time.clear();
      for (const buf of tier.channels.values()) buf.clear();
      tier.nextSample = 0;
    }
  }

  tierNames(): string[] {
    return this.tiers.map((t) => t.config.name);
  }

  /**
   * Fetch a series. Picks the finest tier that covers `span` seconds unless a
   * tier is named. Unknown channels are omitted.
   */
  query(channelIds: readonly string[], span: number, tierName?: string): Series {
    const tier =
      (tierName && this.tiers.find((t) => t.config.name === tierName)) ||
      this.tiers.find((t) => t.config.interval * t.config.capacity >= span) ||
      this.tiers[this.tiers.length - 1]!;
    const count = Math.min(tier.time.size, Math.ceil(span / tier.config.interval) + 1);
    const values: Record<string, number[]> = {};
    for (const id of channelIds) {
      const buf = tier.channels.get(id);
      if (buf) values[id] = buf.toArray(count);
    }
    return { tier: tier.config.name, time: tier.time.toArray(count), values };
  }
}
