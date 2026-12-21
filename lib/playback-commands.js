import { randomUUID } from 'node:crypto';

const DEFAULT_TTL_MS = 120_000;
const DEFAULT_MAX_PENDING = 20;

/**
 * In-memory playback command queue that bridges the Host-side agent tool and
 * the browser client (the only place audio actually exists). A tool enqueues a
 * command; the client polls, executes, and acks it. The client also reports
 * playback state back so the `playback` tool action can read "what is playing".
 *
 * Commands expire after `ttlMs` so a stale "play" intent never fires much
 * later (for example when the client reconnects long after the request). The
 * queue is capped so an offline client cannot grow it without bound. State is
 * deliberately not persisted: a restart simply starts with an empty queue.
 */
export class PlaybackCommands {
  constructor({ ttlMs = DEFAULT_TTL_MS, maxPending = DEFAULT_MAX_PENDING } = {}) {
    this.ttlMs = ttlMs;
    this.maxPending = maxPending;
    this.pending = [];
    this.lastState = null;
  }

  /** Queue a command. `kind` is play|pause|stop|next|previous. */
  enqueue(command) {
    const item = {
      id: randomUUID().replaceAll('-', ''),
      kind: command.kind,
      createdAt: Date.now(),
    };
    if (typeof command.trackId === 'string' && command.trackId) item.trackId = command.trackId;
    if (command.shuffle === true) item.shuffle = true;
    this.pending.push(item);
    if (this.pending.length > this.maxPending) {
      this.pending.splice(0, this.pending.length - this.maxPending);
    }
    return item;
  }

  /** Drop expired commands and return the remaining ones (copies). */
  pendingCommands() {
    const now = Date.now();
    this.pending = this.pending.filter((command) => now - command.createdAt <= this.ttlMs);
    return this.pending.map((command) => ({ ...command }));
  }

  /** Mark a command as executed by the client. */
  ack(commandId) {
    this.pending = this.pending.filter((command) => command.id !== commandId);
  }

  /** Record the client-reported playback state. */
  reportState(state) {
    this.lastState = { ...state, reportedAt: Date.now() };
  }

  /** The last reported playback state, or null when never reported. */
  getState() {
    return this.lastState ? { ...this.lastState } : null;
  }
}
