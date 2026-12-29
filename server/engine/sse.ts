import type { SSEEvent } from '../../shared/types.ts';

type Subscriber = (event: SSEEvent) => void;

interface Connection {
  send: Subscriber;
  userId: number | null;
  connectedAt: number;
}

const connections = new Map<number, Connection>();
let seq = 0;
let encoded: { event: SSEEvent; payload: string } | null = null;

/**
 * Serializes an event once and reuses the string for every subscriber of that
 * same event object. `broadcast` primes the cache, so N tabs cost one
 * `JSON.stringify`.
 */
export function encodeEvent(event: SSEEvent): string {
  if (encoded !== null && encoded.event === event) return encoded.payload;
  const payload = JSON.stringify(event);
  encoded = { event, payload };
  return payload;
}

export const sseHub = {
  /** Registers a writer. Returns an idempotent unsubscribe. */
  subscribe(send: Subscriber, userId: number | null = null): () => void {
    const id = ++seq;
    connections.set(id, { send, userId, connectedAt: Date.now() });
    let released = false;
    return () => {
      if (released) return;
      released = true;
      connections.delete(id);
    };
  },

  /** Writes to every subscriber. Never throws; a dead writer is dropped. */
  broadcast(event: SSEEvent): void {
    if (connections.size === 0) return;
    encodeEvent(event);
    for (const [id, connection] of connections) {
      try {
        connection.send(event);
      } catch {
        connections.delete(id);
      }
    }
  },

  /** Writes only to subscribers belonging to `userId`. */
  sendToUser(userId: number, event: SSEEvent): void {
    if (connections.size === 0) return;
    encodeEvent(event);
    for (const [id, connection] of connections) {
      if (connection.userId !== userId) continue;
      try {
        connection.send(event);
      } catch {
        connections.delete(id);
      }
    }
  },

  clientCount(): number {
    return connections.size;
  },
};
