/**
 * `@omelhorsite/sdk/game` - achievements for a web game running on the site.
 * Browser only.
 *
 * ```ts
 * import { unlock } from "@omelhorsite/sdk/game";
 *
 * unlock("primeira-pedra");
 * ```
 *
 * No setup and no credential: the first call connects to the embedding page,
 * and calls made before it answers wait for it. Outside the site every call
 * resolves `null`; pass `init({ debug: true })` to see what would have been
 * sent.
 */

import {
  GameBridge,
  type GameBridgeEvent,
  type GameBridgeListener,
  type GameBridgeOptions,
  type GameBridgePlayer,
} from "./bridge";
import type { GameUnlockResult } from "../resources/games/types";

export * from "./bridge";
export type {
  GameAchievement,
  GameAchievementPoints,
  GameAchievementTier,
  GameAchievementUnlockBy,
  GameRef,
  GameUnlockResult,
} from "../resources/games/types";

let shared: GameBridge | undefined;

/**
 * Configures the shared bridge, making it if needed. Optional: every function
 * below makes it on first use. Call it first if you want `debug` or other
 * timeouts; once the bridge exists only `debug` can still change.
 */
export function init(options: GameBridgeOptions = {}): GameBridge {
  if (shared === undefined) shared = new GameBridge(options);
  else if (options.debug !== undefined) shared.setDebug(options.debug);
  return shared;
}

function bridge(): GameBridge {
  return shared ?? init();
}

/** Unlocks an achievement. Resolves `null` outside the site. */
export function unlock(key: string): Promise<GameUnlockResult | null> {
  return bridge().unlock(key);
}

/** Raises a counter achievement to `value`; reaching its maximum unlocks it. */
export function progress(key: string, value: number): Promise<GameUnlockResult | null> {
  return bridge().progress(key, value);
}

/** `{ signedIn, handle }` of whoever is playing. Resolves `null` outside the site. */
export function player(): Promise<GameBridgePlayer | null> {
  return bridge().player();
}

/** Tells the page the game has loaded. */
export function ready(): Promise<void> {
  return bridge().ready();
}

/** Listens to `pause`, `resume` and `player` changes. Returns an unsubscribe function. */
export function on<E extends GameBridgeEvent>(event: E, listener: GameBridgeListener<E>): () => void {
  return bridge().on(event, listener);
}

/** Reports the canvas's natural size so the page can fit the frame. */
export function reportSize(width: number, height: number): void {
  bridge().reportSize(width, height);
}
