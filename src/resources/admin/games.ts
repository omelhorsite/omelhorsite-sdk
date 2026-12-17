/** `oms.admin.games` - the review queue and moderation of games. Administrators only. */

import { Resource } from "../../http";
import { listQuery, paginate } from "../../listing";
import type { ListParams } from "../../listing";
import type { Id, Paginated, RequestOptions } from "../../types";
import type { GAME_FILTER_COLUMNS } from "../games/index";
import type { Game, GameBuild, GameStatus } from "../games/types";

/** Filters for {@link AdminGamesNamespace.list}. */
export interface ListAdminGamesParams extends ListParams<(typeof GAME_FILTER_COLUMNS)[number]> {
  /** Omit for the server's default view. */
  readonly status?: Exclude<GameStatus, "draft">;
}

/** What an administrator can do to a game. */
export type AdminGameAction = "approve" | "reject" | "hide" | "unhide" | "remove" | "verify" | "unverify";

const path = (slug: string): string => `/admin/games/${encodeURIComponent(slug)}`;

/** `oms.admin.games`. */
export class AdminGamesNamespace extends Resource {
  /** `GET /admin/games` - with `pending_builds` on each game. */
  async list(params: ListAdminGamesParams = {}, options: RequestOptions = {}): Promise<Paginated<Game>> {
    const top = params.status === undefined ? {} : { status: params.status };
    return paginate(params, 50, (at) =>
      this.http.get<Game[]>("/admin/games", { ...options, query: listQuery(params, at, { top }) }),
    );
  }

  /** `POST /admin/games/:slug/:action`. The note is shown to the owner. */
  async act(slug: string, action: AdminGameAction, note?: string, options: RequestOptions = {}): Promise<Game> {
    return this.http.post<Game>(`${path(slug)}/${action}`, note === undefined ? {} : { note }, options);
  }

  approve(slug: string, note?: string, options?: RequestOptions): Promise<Game> {
    return this.act(slug, "approve", note, options);
  }

  reject(slug: string, note?: string, options?: RequestOptions): Promise<Game> {
    return this.act(slug, "reject", note, options);
  }

  hide(slug: string, note?: string, options?: RequestOptions): Promise<Game> {
    return this.act(slug, "hide", note, options);
  }

  unhide(slug: string, note?: string, options?: RequestOptions): Promise<Game> {
    return this.act(slug, "unhide", note, options);
  }

  remove(slug: string, note?: string, options?: RequestOptions): Promise<Game> {
    return this.act(slug, "remove", note, options);
  }

  verify(slug: string, note?: string, options?: RequestOptions): Promise<Game> {
    return this.act(slug, "verify", note, options);
  }

  unverify(slug: string, note?: string, options?: RequestOptions): Promise<Game> {
    return this.act(slug, "unverify", note, options);
  }

  /** `POST /admin/games/:slug/builds/:id/approve`. */
  async approveBuild(slug: string, buildId: Id, note?: string, options: RequestOptions = {}): Promise<GameBuild> {
    return this.http.post<GameBuild>(
      `${path(slug)}/builds/${encodeURIComponent(buildId)}/approve`,
      note === undefined ? {} : { note },
      options,
    );
  }

  /** `POST /admin/games/:slug/builds/:id/reject`. */
  async rejectBuild(slug: string, buildId: Id, note?: string, options: RequestOptions = {}): Promise<GameBuild> {
    return this.http.post<GameBuild>(
      `${path(slug)}/builds/${encodeURIComponent(buildId)}/reject`,
      note === undefined ? {} : { note },
      options,
    );
  }

  /** `DELETE /admin/games/:slug/players/:userId/achievements/:key`. */
  async revokeAchievement(slug: string, userId: Id, key: string, options: RequestOptions = {}): Promise<void> {
    await this.http.delete<void>(
      `${path(slug)}/players/${encodeURIComponent(userId)}/achievements/${encodeURIComponent(key)}`,
      options,
    );
  }
}
