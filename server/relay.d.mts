/** Minimal types for the relay (the project does not depend on Node's type declarations). */
export interface RelayServer {
  listen(port: number, host: string, cb: () => void): void;
  address(): unknown;
  close(): void;
  closeAllConnections(): void;
}
export function createRelay(options?: { pollMs?: number; idleMs?: number }): RelayServer;
