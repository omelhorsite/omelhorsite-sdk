/**
 * Entry of the standalone `oms.js`: the bridge as `window.OMS`, for games that
 * do not use npm.
 *
 * ```html
 * <script src="https://<games domain>/oms.js"></script>
 * <script>OMS.unlock("primeira-pedra")</script>
 * ```
 */

import { init, on, player, progress, ready, reportSize, unlock } from "./index";

/** What `window.OMS` holds. */
export interface OmsGlobal {
  readonly init: typeof init;
  readonly unlock: typeof unlock;
  readonly progress: typeof progress;
  readonly player: typeof player;
  readonly ready: typeof ready;
  readonly on: typeof on;
  readonly reportSize: typeof reportSize;
}

const api: OmsGlobal = Object.freeze({ init, unlock, progress, player, ready, on, reportSize });

(globalThis as { OMS?: OmsGlobal }).OMS = api;
