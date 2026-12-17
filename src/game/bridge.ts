/**
 * The bridge between a web game and the omelhorsite page that embeds it.
 *
 * The game never sees the player's credential: it posts messages to the parent
 * page, and the page calls the API with its own session. Outside that page (a
 * local file, a dev server, another site) the bridge runs in test mode: every
 * call resolves `null` and nothing is sent.
 */

import type { GameUnlockResult } from "../resources/games/types";

/** Protocol version sent in the handshake. */
export const GAME_BRIDGE_VERSION = 1;

/** Exact parent origins the bridge talks to, besides `http://localhost:<port>`. */
export const GAME_BRIDGE_PARENT_ORIGINS = Object.freeze([
  "https://omelhorsite.pt",
  "https://www.omelhorsite.pt",
  "https://localhost",
  "capacitor://localhost",
] as const);

/** Whether a page at this origin may answer the bridge. */
export function isGameBridgeParentOrigin(origin: string): boolean {
  return (
    (GAME_BRIDGE_PARENT_ORIGINS as readonly string[]).includes(origin) || /^http:\/\/localhost(:\d{1,5})?$/.test(origin)
  );
}

/** The person playing, as far as the game is allowed to know. */
export interface GameBridgePlayer {
  readonly signedIn: boolean;
  readonly handle: string | null;
}

/** Events the page sends. */
export type GameBridgeEvent = "pause" | "resume" | "player";

/** Listener for {@link GameBridge.on}. `player` listeners receive the new player. */
export type GameBridgeListener<E extends GameBridgeEvent> = E extends "player" ? (player: GameBridgePlayer) => void : () => void;

/**
 * A call the page refused.
 *
 * `code` is `not_signed_in` (the page keeps the unlock and retries after the
 * person signs in), `timeout` (no answer in time), or an API code such as
 * `too_early`, `server_only` or `achievement_not_found`.
 */
export class OmsGameBridgeError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "OmsGameBridgeError";
    this.code = code;
  }
}

/** The slice of `MessageEvent` the bridge reads. */
export interface GameBridgeMessageEvent {
  readonly data: unknown;
  readonly origin: string;
  readonly source: unknown;
}

/** The slice of `window` the bridge needs. Injectable for tests. */
export interface GameBridgeWindow {
  readonly parent: { postMessage(message: unknown, targetOrigin: string): void } | null;
  readonly location?: {
    readonly protocol?: string;
    readonly ancestorOrigins?: { readonly length: number; readonly [index: number]: string };
  };
  addEventListener(type: "message", listener: (event: GameBridgeMessageEvent) => void): void;
  removeEventListener(type: "message", listener: (event: GameBridgeMessageEvent) => void): void;
}

/** Options for {@link GameBridge}. */
export interface GameBridgeOptions {
  /** Log what the bridge does, test mode included, to the console. Off by default. */
  readonly debug?: boolean;
  /** How long a call waits for the page. Defaults to 15 000 ms. */
  readonly timeoutMs?: number;
  /** How long to wait for the page's handshake before switching to test mode. Defaults to 10 000 ms. */
  readonly handshakeMs?: number;
  /** Defaults to the global `window`. */
  readonly window?: GameBridgeWindow;
}

/** `handshake` until the page answers, then `connected`; `test` outside the site. */
export type GameBridgeState = "handshake" | "connected" | "test";

interface Queued {
  readonly message: Record<string, unknown>;
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: OmsGameBridgeError) => void;
}

interface Pending {
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: OmsGameBridgeError) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

const HELLO_RETRY_MS = 500;

/**
 * One connection to the embedding page. Most games use the module functions
 * (`unlock`, `progress`, ...) instead, which share one lazily made bridge.
 *
 * Every method returns a promise, and none of them has to be awaited: a
 * rejection nobody handles is swallowed rather than reported as unhandled.
 */
export class GameBridge {
  private stateValue: GameBridgeState = "handshake";
  private debug: boolean;
  private readonly timeoutMs: number;
  private readonly win: GameBridgeWindow | undefined;
  private parentOrigin: string | undefined;
  private nextId = 0;
  private helloId: string | undefined;
  private helloTimer: ReturnType<typeof setInterval> | undefined;
  private handshakeTimer: ReturnType<typeof setTimeout> | undefined;
  private queue: Queued[] = [];
  private pendingSize: { width: number; height: number } | undefined;
  private readonly pending = new Map<string, Pending>();
  private readonly listeners: { [E in GameBridgeEvent]: Set<GameBridgeListener<E>> } = {
    pause: new Set(),
    resume: new Set(),
    player: new Set(),
  };
  private readonly onMessage = (event: GameBridgeMessageEvent): void => this.receive(event);

  constructor(options: GameBridgeOptions = {}) {
    this.debug = options.debug === true;
    this.timeoutMs = options.timeoutMs ?? 15_000;
    this.win = options.window ?? (globalThis as { window?: GameBridgeWindow }).window;

    const reason = this.testModeReason();
    if (reason !== undefined) {
      this.enterTestMode(reason);
      return;
    }
    this.win!.addEventListener("message", this.onMessage);
    this.helloId = this.id();
    this.sayHello();
    this.helloTimer = setInterval(() => this.sayHello(), HELLO_RETRY_MS);
    this.handshakeTimer = setTimeout(
      () => this.enterTestMode("the page did not answer the handshake"),
      options.handshakeMs ?? 10_000,
    );
  }

  /** Where the bridge is. */
  get state(): GameBridgeState {
    return this.stateValue;
  }

  /** Turns console logging on or off. */
  setDebug(debug: boolean): void {
    this.debug = debug;
  }

  /** Unlocks a `client` achievement. `null` in test mode. */
  unlock(key: string): Promise<GameUnlockResult | null> {
    return this.call<GameUnlockResult>({ type: "unlock", key });
  }

  /** Raises a counter achievement; reaching its maximum unlocks it. `null` in test mode. */
  progress(key: string, value: number): Promise<GameUnlockResult | null> {
    return this.call<GameUnlockResult>({ type: "progress", key, value });
  }

  /** Whether someone is signed in, and their handle. `null` in test mode. */
  player(): Promise<GameBridgePlayer | null> {
    return this.call<GameBridgePlayer>({ type: "player" });
  }

  /** Tells the page the game has loaded, so it can hide its loading screen. */
  async ready(): Promise<void> {
    await this.call<unknown>({ type: "ready" });
  }

  /** The canvas's natural size, so the page can fit the frame. */
  reportSize(width: number, height: number): void {
    if (this.stateValue === "connected") this.post({ oms: 1, type: "resize", width, height });
    else if (this.stateValue === "handshake") this.pendingSize = { width, height };
  }

  /** Listens to the page. Returns a function that stops listening. */
  on<E extends GameBridgeEvent>(event: E, listener: GameBridgeListener<E>): () => void {
    const set = this.listeners[event] as Set<GameBridgeListener<E>>;
    set.add(listener);
    return () => set.delete(listener);
  }

  /** Stops listening and rejects nothing: calls still waiting resolve `null`. */
  close(): void {
    this.enterTestMode("closed");
    this.win?.removeEventListener("message", this.onMessage);
  }

  private testModeReason(): string | undefined {
    const win = this.win;
    if (win === undefined) return "no window";
    const parent = win.parent;
    if (parent === null || parent === undefined || (parent as unknown) === win) return "not inside a frame";
    if (win.location?.protocol === "file:") return "opened from a file";
    const ancestors = win.location?.ancestorOrigins;
    if (ancestors !== undefined && ancestors.length > 0 && !isGameBridgeParentOrigin(ancestors[0]!)) {
      return `embedded by ${ancestors[0]}`;
    }
    return undefined;
  }

  private call<T>(fields: Record<string, unknown>): Promise<T | null> {
    const promise = new Promise<T | null>((resolve, reject) => {
      const entry: Queued = { message: { oms: 1, ...fields }, resolve: resolve as (value: unknown) => void, reject };
      if (this.stateValue === "test") {
        this.log("test mode:", fields);
        resolve(null);
      } else if (this.stateValue === "handshake") {
        this.queue.push(entry);
      } else {
        this.send(entry);
      }
    });
    promise.catch((error: unknown) => this.log("failed:", fields, error));
    return promise;
  }

  private send(entry: Queued): void {
    const id = this.id();
    const timer = setTimeout(() => {
      this.pending.delete(id);
      entry.reject(new OmsGameBridgeError("timeout", `The page did not answer "${String(entry.message["type"])}" in time.`));
    }, this.timeoutMs);
    this.pending.set(id, { resolve: entry.resolve, reject: entry.reject, timer });
    this.post({ ...entry.message, id });
  }

  private receive(event: GameBridgeMessageEvent): void {
    const data = event.data as Record<string, unknown> | null;
    if (typeof data !== "object" || data === null || data["oms"] !== 1) return;
    if (event.source !== this.win?.parent) return;
    const accepted =
      this.parentOrigin === undefined ? isGameBridgeParentOrigin(event.origin) : event.origin === this.parentOrigin;
    if (!accepted) {
      this.log("ignored a message from", event.origin);
      return;
    }

    const re = data["re"];
    if (typeof re === "string") {
      if (re === this.helloId) {
        if (data["ok"] === true) this.connect(event.origin, data["result"]);
        return;
      }
      const pending = this.pending.get(re);
      if (pending === undefined) return;
      this.pending.delete(re);
      clearTimeout(pending.timer);
      if (data["ok"] === true) {
        pending.resolve(data["result"] ?? null);
      } else {
        const error = (data["error"] ?? {}) as { code?: unknown; message?: unknown };
        pending.reject(
          new OmsGameBridgeError(
            typeof error.code === "string" ? error.code : "unknown",
            typeof error.message === "string" ? error.message : "The page refused the call.",
          ),
        );
      }
      return;
    }

    switch (data["type"]) {
      case "pause":
        this.emit("pause");
        break;
      case "resume":
        this.emit("resume");
        break;
      case "player":
        this.emit("player", data["player"] as GameBridgePlayer);
        break;
    }
  }

  private connect(origin: string, result: unknown): void {
    if (this.stateValue === "connected") return;
    this.stopHandshake();
    this.stateValue = "connected";
    this.parentOrigin = origin;
    this.log("connected to", origin);
    const player = (result as { player?: GameBridgePlayer } | null)?.player;
    if (player !== undefined) this.emit("player", player);
    const queue = this.queue;
    this.queue = [];
    for (const entry of queue) this.send(entry);
    if (this.pendingSize !== undefined) {
      this.reportSize(this.pendingSize.width, this.pendingSize.height);
      this.pendingSize = undefined;
    }
  }

  private enterTestMode(reason: string): void {
    this.stopHandshake();
    if (this.stateValue === "connected" && reason !== "closed") return;
    this.stateValue = "test";
    this.parentOrigin = undefined;
    if (reason !== "closed") this.log(`test mode (${reason}): calls resolve null and nothing is saved.`);
    const queue = this.queue;
    this.queue = [];
    for (const entry of queue) {
      this.log("test mode:", entry.message);
      entry.resolve(null);
    }
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.resolve(null);
      this.pending.delete(id);
    }
  }

  private stopHandshake(): void {
    if (this.helloTimer !== undefined) clearInterval(this.helloTimer);
    if (this.handshakeTimer !== undefined) clearTimeout(this.handshakeTimer);
    this.helloTimer = undefined;
    this.handshakeTimer = undefined;
  }

  private sayHello(): void {
    this.post({ oms: 1, id: this.helloId, type: "hello", version: GAME_BRIDGE_VERSION });
  }

  private post(message: Record<string, unknown>): void {
    try {
      this.win?.parent?.postMessage(message, this.parentOrigin ?? "*");
    } catch (error) {
      this.log("could not post to the page:", error);
    }
  }

  private emit<E extends GameBridgeEvent>(event: E, ...args: Parameters<GameBridgeListener<E>>): void {
    for (const listener of this.listeners[event]) {
      try {
        (listener as (...a: unknown[]) => void)(...args);
      } catch (error) {
        this.log(`a "${event}" listener threw:`, error);
      }
    }
  }

  private id(): string {
    this.nextId += 1;
    return String(this.nextId);
  }

  private log(...args: unknown[]): void {
    if (this.debug) console.info("[OMS]", ...args);
  }
}
