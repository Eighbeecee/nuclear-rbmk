/**
 * Shared UI context: the simulation client, model metadata, the latest frame,
 * and the input plumbing that every widget uses.
 */
import type { SimClient } from '../engine/client';
import type { Frame, ModelMeta } from '../engine/protocol';
import type { InputDef, InputValue, TagDef, TagValue } from '../engine/types';

export interface UiContext {
  client: SimClient;
  meta: ModelMeta;
  tags: Map<string, TagDef>;
  inputs: Map<string, InputDef>;
  /** Most recent frame (always set once the app is running). */
  frame(): Frame;
  value(tag: string): TagValue | undefined;
  num(tag: string): number;
  input(id: string): InputValue | undefined;
  set(id: string, value: InputValue): void;
  /** Momentary button: hold while the pointer is down. Returns cleanup-free handlers. */
  bindHold(el: HTMLElement, id: string): void;
  /** Switch to a screen by id. */
  show(screenId: string): void;
}

export function createContext(
  client: SimClient,
  meta: ModelMeta,
  getFrame: () => Frame,
  show: (id: string) => void,
): UiContext {
  const tags = new Map(meta.tags.map((t) => [t.id, t]));
  const inputs = new Map(meta.inputs.map((i) => [i.id, i]));
  const ctx: UiContext = {
    client,
    meta,
    tags,
    inputs,
    frame: getFrame,
    value: (tag) => getFrame().tags[tag],
    num: (tag) => {
      const v = getFrame().tags[tag];
      return typeof v === 'number' ? v : typeof v === 'boolean' ? Number(v) : NaN;
    },
    input: (id) => getFrame().inputs[id],
    set: (id, value) => client.setInput(id, value),
    bindHold(el, id) {
      let held = false;
      const press = (e: Event) => {
        e.preventDefault();
        held = true;
        el.classList.add('held');
        client.setInput(id, true);
      };
      const release = () => {
        if (!held) return;
        held = false;
        el.classList.remove('held');
        client.setInput(id, false);
      };
      el.addEventListener('pointerdown', press);
      el.addEventListener('pointerup', release);
      el.addEventListener('pointerleave', release);
      el.addEventListener('pointercancel', release);
      el.addEventListener('keydown', (e) => {
        if ((e.key === 'Enter' || e.key === ' ') && !held) press(e);
      });
      el.addEventListener('keyup', release);
      el.addEventListener('blur', release);
    },
    show,
  };
  return ctx;
}
