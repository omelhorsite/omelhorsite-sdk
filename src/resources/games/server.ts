/** `OmsGameServer`: a game's own server unlocking achievements with its key. */

import { ApiClient } from "../../http";
import type { FetchLike, Id, RequestOptions, RetryOptions } from "../../types";
import type { GameAchievement, GameUnlockResult } from "./types";

/** Constructor options for {@link OmsGameServer}. */
export interface OmsGameServerOptions {
  /** The game's server key, `oms_game_…`. Keep it on the server; never ship it in a client. */
  readonly key: string;
  /** API root. Defaults to `https://backend.omelhorsite.pt`. */
  readonly baseUrl?: string;
  /** Defaults to `globalThis.fetch`. */
  readonly fetch?: FetchLike;
  readonly timeoutMs?: number;
  readonly retry?: RetryOptions | false;
}

/**
 * A game server's client, authenticated by the game's key rather than by a
 * person. It can unlock both `client` and `server` achievements, but only for
 * people who have played the game at least once (`404 player_not_found`
 * otherwise). At most 600 calls per minute per key.
 *
 * ```ts
 * import { OmsGameServer } from "@omelhorsite/sdk";
 *
 * const game = new OmsGameServer({ key: env.OMS_GAME_KEY });
 * await game.unlock(userId, "sal-gema");
 * ```
 *
 * `userId` is the person's stable id: the `sub` of their id token.
 */
export class OmsGameServer {
  /** The transport, for an endpoint not wrapped here. */
  readonly http: ApiClient;

  constructor(options: OmsGameServerOptions) {
    if (!options.key.startsWith("oms_game_")) {
      throw new TypeError("OmsGameServer needs a game key, which starts with `oms_game_`.");
    }
    const key = options.key;
    this.http = new ApiClient({
      tokens: { getToken: () => key },
      ...(options.baseUrl === undefined ? {} : { baseUrl: options.baseUrl }),
      ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
      ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
      ...(options.retry === undefined ? {} : { retry: options.retry }),
    });
  }

  /** `POST /game_api/v1/achievements/:key/unlock`. `newly: false` when already unlocked. */
  async unlock(userId: Id, key: string, options: RequestOptions = {}): Promise<GameUnlockResult> {
    return this.http.post<GameUnlockResult>(
      `/game_api/v1/achievements/${encodeURIComponent(key)}/unlock`,
      { user_id: userId },
      options,
    );
  }

  /** `POST /game_api/v1/achievements/:key/progress`. Only goes up; reaching `progress_max` unlocks. */
  async progress(userId: Id, key: string, value: number, options: RequestOptions = {}): Promise<GameUnlockResult> {
    return this.http.post<GameUnlockResult>(
      `/game_api/v1/achievements/${encodeURIComponent(key)}/progress`,
      { user_id: userId, value },
      options,
    );
  }

  /** `GET /game_api/v1/players/:userId/achievements` - this game's achievements, as that player sees them. */
  async playerAchievements(userId: Id, options: RequestOptions = {}): Promise<GameAchievement[]> {
    return this.http.get<GameAchievement[]>(`/game_api/v1/players/${encodeURIComponent(userId)}/achievements`, options);
  }

  /** `DELETE /game_api/v1/players/:userId/achievements/:key` - takes an achievement back. */
  async revoke(userId: Id, key: string, options: RequestOptions = {}): Promise<void> {
    await this.http.delete<void>(
      `/game_api/v1/players/${encodeURIComponent(userId)}/achievements/${encodeURIComponent(key)}`,
      options,
    );
  }
}
