/**
 * The `games` namespace: the catalogue, achievements, play sessions, and the
 * publishing tools for a game's owner.
 *
 * A web game running on the site does not use this: it talks to the page
 * through `@omelhorsite/sdk/game`. This is for reading (profiles, other sites),
 * for desktop games signed in with a `games:play` token, and for owners.
 */

import { OmsApiError } from "../../errors";
import { Resource } from "../../http";
import { listQuery, paginate } from "../../listing";
import type { BASE_FILTER_COLUMNS, ListParams } from "../../listing";
import type { Id, Paginated, QueryParams, RequestOptions } from "../../types";
import {
  GAME_ERROR_CODES,
  type Game,
  type GameAchievement,
  type GameAchievementDefinition,
  type GameAchievementPoints,
  type GameAchievementUnlockBy,
  type GameBuild,
  type GameBuildUpload,
  type GameContentWarning,
  type GameErrorCode,
  type GameExternalLink,
  type GameImageUpload,
  type GameKey,
  type GameKeyWithSecret,
  type GameLocale,
  type GameLocalizedText,
  type GamePlatform,
  type GameSession,
  type GameUnlockResult,
  type GameUserAchievement,
} from "./types";

export * from "./server";
export * from "./types";

/** `GET /games` and `GET /games/mine` filter on {@link BASE_FILTER_COLUMNS} only. */
export const GAME_FILTER_COLUMNS = Object.freeze([] as const);

/** Filters for {@link GamesNamespace.list}. */
export interface ListGamesParams extends ListParams<(typeof GAME_FILTER_COLUMNS)[number]> {
  /** Free-text search over title and tagline. */
  readonly q?: string;
  /** `true` for the site's own games only, `false` for community games only. */
  readonly firstParty?: boolean;
}

/** Arguments for {@link GamesNamespace.create}. */
export interface CreateGameInput {
  /** `[a-z0-9-]`, at most 48 characters. Permanent: it is also the web game's address. */
  readonly slug: string;
  /** At most 60 characters. */
  readonly title: string;
  /** At most 120 characters. */
  readonly tagline: string;
  readonly description: string;
  readonly contentWarnings?: readonly GameContentWarning[];
  /** A captcha token from the site's captcha widget. */
  readonly captcha: string;
}

/**
 * Fields an owner may change. Changing the title, description, links or
 * `connectSrc` of a published game that is not verified sends it back to
 * review (`pending`).
 */
export interface UpdateGameInput {
  readonly title?: string;
  readonly tagline?: string;
  readonly description?: string;
  readonly contentWarnings?: readonly GameContentWarning[];
  readonly externalLinks?: readonly GameExternalLink[];
  /** Extra hosts the web build may connect to, e.g. `wss://play.example.com`. */
  readonly connectSrc?: readonly string[];
  readonly isolated?: boolean;
  /** The OAuth client a desktop build signs in with. `null` unlinks it. */
  readonly oauthApplicationId?: number | null;
}

/** One achievement in {@link GamesNamespace.putAchievements}. */
export interface GameAchievementInput {
  readonly key: string;
  readonly names: GameLocalizedText;
  readonly descriptions: GameLocalizedText;
  /** Cannot change once anybody has unlocked it (`409 achievement_locked`). */
  readonly points: GameAchievementPoints;
  readonly secret?: boolean;
  readonly unlockBy: GameAchievementUnlockBy;
  readonly minSessionSeconds?: number;
  readonly progressMax?: number | null;
  readonly position?: number;
  readonly retired?: boolean;
  /** Image name from {@link GameImagesNamespace.presign} (`ach-<key>`). */
  readonly icon?: string;
}

/** Arguments for {@link GameImagesNamespace.presign}. */
export interface PresignGameImageInput {
  readonly kind: "icon" | "cover" | "achievement";
  /** The achievement key, for `kind: "achievement"`. */
  readonly key?: string;
  readonly contentType: "image/png" | "image/webp";
  /** Bytes. At most 256 KB for icons and 1 MB for covers. */
  readonly size: number;
  /** Hex SHA-256 of the bytes. */
  readonly sha256: string;
}

/** Arguments for {@link GameBuildsNamespace.create}. */
export interface CreateGameBuildInput {
  readonly platform: GamePlatform;
  readonly version: string;
  readonly fileName: string;
  /** Bytes. Web builds are a zip of at most 250 MB; others at most 500 MB. */
  readonly size: number;
  /** Hex SHA-256 of the file. */
  readonly sha256: string;
}

/** One finished part of a multipart build upload. */
export interface GameBuildPart {
  readonly number: number;
  /** The `ETag` header the part's `PUT` answered with. */
  readonly etag: string;
}

/** Options for reading achievements. */
export interface GameAchievementsOptions extends RequestOptions {
  /** Defaults to `pt`. */
  readonly locale?: GameLocale;
}

/** Options for {@link GamesNamespace.userAchievements}. */
export interface GameUserAchievementsOptions extends GameAchievementsOptions {
  /** Only this game's achievements. */
  readonly game?: string;
}

/** Options for {@link GamesNamespace.play}. */
export interface GamePlayOptions extends RequestOptions {
  /** Heartbeat interval in milliseconds. Defaults to 60 000. `0` sends none. */
  readonly heartbeatMs?: number;
}

/**
 * The machine-readable reason a games call failed, read from the error body,
 * or `undefined` for any other failure.
 *
 * ```ts
 * try { await play.unlock("boss") } catch (e) {
 *   if (gameErrorCode(e) === "too_early") retryLater();
 * }
 * ```
 */
export function gameErrorCode(error: unknown): GameErrorCode | undefined {
  if (!(error instanceof OmsApiError)) return undefined;
  const body = error.body as { error?: unknown } | null | undefined;
  const code = typeof body === "object" && body !== null ? body.error : undefined;
  return (GAME_ERROR_CODES as readonly unknown[]).includes(code) ? (code as GameErrorCode) : undefined;
}

const path = (slug: string): string => `/games/${encodeURIComponent(slug)}`;

/**
 * An open play session with its heartbeat running. Made by
 * {@link GamesNamespace.play}; call {@link end} when the game closes.
 */
export class GamePlay {
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(
    private readonly games: GamesNamespace,
    readonly slug: string,
    readonly session: GameSession,
    heartbeatMs: number,
  ) {
    if (heartbeatMs > 0) {
      this.timer = setInterval(() => {
        this.heartbeat().catch(() => undefined);
      }, heartbeatMs);
    }
  }

  /** Unlocks an achievement in this session. */
  unlock(key: string, options: RequestOptions = {}): Promise<GameUnlockResult> {
    return this.games.unlock(this.slug, key, this.session.id, options);
  }

  /** Raises a counter achievement in this session. */
  progress(key: string, value: number, options: RequestOptions = {}): Promise<GameUnlockResult> {
    return this.games.progress(this.slug, key, value, this.session.id, options);
  }

  /** Keeps the session open. Sent automatically unless `heartbeatMs` was `0`. */
  heartbeat(options: RequestOptions = {}): Promise<void> {
    return this.games.sessions.heartbeat(this.slug, this.session.id, options);
  }

  /** Stops the heartbeat and closes the session. */
  end(options: RequestOptions = {}): Promise<void> {
    if (this.timer !== undefined) clearInterval(this.timer);
    this.timer = undefined;
    return this.games.sessions.end(this.slug, this.session.id, options);
  }
}

/**
 * Play sessions. Unlocking with a person's credential needs an open session of
 * that game, and an achievement with `min_session_seconds` only unlocks once
 * the session is that old (`425 too_early`).
 */
export class GameSessionsNamespace extends Resource {
  /** `POST /games/:slug/sessions`. At most 10 per minute per person. */
  async start(slug: string, options: RequestOptions = {}): Promise<GameSession> {
    return this.http.post<GameSession>(`${path(slug)}/sessions`, {}, options);
  }

  /** `POST /games/:slug/sessions/:id/heartbeat`. Send one every 60 seconds. */
  async heartbeat(slug: string, sessionId: Id, options: RequestOptions = {}): Promise<void> {
    await this.http.post<void>(`${path(slug)}/sessions/${encodeURIComponent(sessionId)}/heartbeat`, {}, options);
  }

  /** `POST /games/:slug/sessions/:id/end`. */
  async end(slug: string, sessionId: Id, options: RequestOptions = {}): Promise<void> {
    await this.http.post<void>(`${path(slug)}/sessions/${encodeURIComponent(sessionId)}/end`, {}, options);
  }
}

/** Images for a game's page and its achievements. Owner only. */
export class GameImagesNamespace extends Resource {
  /**
   * `POST /games/:slug/images` - where to `PUT` an icon, cover or achievement
   * icon. Send the bytes to `upload.url` with `upload.headers`.
   */
  async presign(slug: string, input: PresignGameImageInput, options: RequestOptions = {}): Promise<GameImageUpload> {
    return this.http.post<GameImageUpload>(
      `${path(slug)}/images`,
      { kind: input.kind, key: input.key, content_type: input.contentType, size: input.size, sha256: input.sha256 },
      options,
    );
  }
}

/** Server keys (`oms_game_…`) for {@link OmsGameServer}. Owner only, at most 5 active. */
export class GameKeysNamespace extends Resource {
  /** `GET /games/:slug/keys`. */
  async list(slug: string, options: RequestOptions = {}): Promise<GameKey[]> {
    return this.http.get<GameKey[]>(`${path(slug)}/keys`, options);
  }

  /**
   * `POST /games/:slug/keys`. The only time the secret is returned. Needs a
   * recent browser sign-in.
   */
  async create(slug: string, label: string, options: RequestOptions = {}): Promise<GameKeyWithSecret> {
    return this.http.post<GameKeyWithSecret>(`${path(slug)}/keys`, { label }, options);
  }

  /** `DELETE /games/:slug/keys/:id`. */
  async revoke(slug: string, id: Id, options: RequestOptions = {}): Promise<void> {
    await this.http.delete<void>(`${path(slug)}/keys/${encodeURIComponent(id)}`, options);
  }
}

/**
 * Builds: the web zip and the download files. Create one, upload the file to
 * the returned target, `finish` it, wait for `ready`, then `publish`.
 */
export class GameBuildsNamespace extends Resource {
  /** `GET /games/:slug/builds`. Poll it while a build is `processing`. */
  async list(slug: string, options: RequestOptions = {}): Promise<GameBuild[]> {
    return this.http.get<GameBuild[]>(`${path(slug)}/builds`, options);
  }

  /**
   * `POST /games/:slug/builds`. Counts against the `game_bytes` and
   * `game_builds` quotas.
   */
  async create(slug: string, input: CreateGameBuildInput, options: RequestOptions = {}): Promise<GameBuildUpload> {
    return this.http.post<GameBuildUpload>(
      `${path(slug)}/builds`,
      { platform: input.platform, version: input.version, file_name: input.fileName, size: input.size, sha256: input.sha256 },
      options,
    );
  }

  /** `POST /games/:slug/builds/:id/finish`. Pass `parts` for a multipart upload. */
  async finish(slug: string, id: Id, parts?: readonly GameBuildPart[], options: RequestOptions = {}): Promise<GameBuild> {
    return this.http.post<GameBuild>(
      `${path(slug)}/builds/${encodeURIComponent(id)}/finish`,
      parts === undefined ? {} : { parts },
      options,
    );
  }

  /**
   * `POST /games/:slug/builds/:id/publish`. A web build goes live at once; a
   * download build is shown only after an administrator approves it.
   */
  async publish(slug: string, id: Id, options: RequestOptions = {}): Promise<GameBuild> {
    return this.http.post<GameBuild>(`${path(slug)}/builds/${encodeURIComponent(id)}/publish`, {}, options);
  }

  /** `DELETE /games/:slug/builds/:id`. */
  async delete(slug: string, id: Id, options: RequestOptions = {}): Promise<void> {
    await this.http.delete<void>(`${path(slug)}/builds/${encodeURIComponent(id)}`, options);
  }
}

/**
 * `oms.games`.
 *
 * ```ts
 * const page = await oms.games.list({ q: "cavernas" });
 * const achievements = await oms.games.achievements("snake", { locale: "en" });
 *
 * // a desktop game signed in with the device flow and the games:play scope
 * const play = await oms.games.play("cavernas");
 * await play.unlock("primeira-pedra");
 * await play.end();
 * ```
 */
export class GamesNamespace extends Resource {
  readonly sessions: GameSessionsNamespace;
  readonly images: GameImagesNamespace;
  readonly keys: GameKeysNamespace;
  readonly builds: GameBuildsNamespace;

  constructor(http: ConstructorParameters<typeof Resource>[0]) {
    super(http);
    this.sessions = new GameSessionsNamespace(http);
    this.images = new GameImagesNamespace(http);
    this.keys = new GameKeysNamespace(http);
    this.builds = new GameBuildsNamespace(http);
  }

  /** `GET /games` - published games only. Works anonymously. */
  async list(params: ListGamesParams = {}, options: RequestOptions = {}): Promise<Paginated<Game>> {
    const top: QueryParams = {};
    if (params.q !== undefined) top["q"] = params.q;
    if (params.firstParty !== undefined) top["first_party"] = params.firstParty;
    return paginate(params, 50, (at) =>
      this.http.get<Game[]>("/games", { ...options, query: listQuery(params, at, { top }) }),
    );
  }

  /** `GET /games/mine` - your games, in every status. */
  async mine(params: ListParams<(typeof GAME_FILTER_COLUMNS)[number]> = {}, options: RequestOptions = {}): Promise<Paginated<Game>> {
    return paginate(params, 50, (at) => this.http.get<Game[]>("/games/mine", { ...options, query: listQuery(params, at) }));
  }

  /** `GET /games/:slug`. Unpublished games are visible to their owner and administrators only. */
  async get(slug: string, options: RequestOptions = {}): Promise<Game> {
    return this.http.get<Game>(path(slug), options);
  }

  /**
   * `GET /games/:slug/achievements` - with the viewer's `unlocked_at` and
   * `progress` when there is a credential.
   */
  async achievements(slug: string, options: GameAchievementsOptions = {}): Promise<GameAchievement[]> {
    const { locale, ...rest } = options;
    return this.http.get<GameAchievement[]>(`${path(slug)}/achievements`, {
      ...rest,
      ...(locale === undefined ? {} : { query: { locale } }),
    });
  }

  /** `GET /games/:slug/achievements?edit=1` - the owner's view, every locale. */
  async achievementDefinitions(slug: string, options: RequestOptions = {}): Promise<GameAchievementDefinition[]> {
    return this.http.get<GameAchievementDefinition[]>(`${path(slug)}/achievements`, { ...options, query: { edit: 1 } });
  }

  /**
   * `GET /users/:id/achievements` - newest first. A `404` when the person keeps
   * achievements private and you are not them.
   */
  async userAchievements(userId: Id, options: GameUserAchievementsOptions = {}): Promise<GameUserAchievement[]> {
    const { locale, game, ...rest } = options;
    const query: QueryParams = {};
    if (game !== undefined) query["game"] = game;
    if (locale !== undefined) query["locale"] = locale;
    return this.http.get<GameUserAchievement[]>(`/users/${encodeURIComponent(userId)}/achievements`, { ...rest, query });
  }

  /**
   * Starts a session and keeps it alive until {@link GamePlay.end}. The usual
   * way for a desktop game to unlock achievements with a `games:play` token.
   */
  async play(slug: string, options: GamePlayOptions = {}): Promise<GamePlay> {
    const { heartbeatMs = 60_000, ...rest } = options;
    const session = await this.sessions.start(slug, rest);
    return new GamePlay(this, slug, session, heartbeatMs);
  }

  /**
   * `POST /games/:slug/achievements/:key/unlock`. Answers `newly: false` when
   * it was already unlocked. Only `client` achievements; `server` ones answer
   * `403 server_only`.
   */
  async unlock(slug: string, key: string, sessionId: Id, options: RequestOptions = {}): Promise<GameUnlockResult> {
    return this.http.post<GameUnlockResult>(
      `${path(slug)}/achievements/${encodeURIComponent(key)}/unlock`,
      { session_id: sessionId },
      options,
    );
  }

  /**
   * `POST /games/:slug/achievements/:key/progress`. The counter only goes up;
   * reaching `progress_max` unlocks.
   */
  async progress(slug: string, key: string, value: number, sessionId: Id, options: RequestOptions = {}): Promise<GameUnlockResult> {
    return this.http.post<GameUnlockResult>(
      `${path(slug)}/achievements/${encodeURIComponent(key)}/progress`,
      { session_id: sessionId, value },
      options,
    );
  }

  /**
   * `POST /games` - a new game in `draft`. Needs a verified email and an
   * account at least 7 days old (`403 not_eligible`), and counts against the
   * `games` quota.
   */
  async create(input: CreateGameInput, options: RequestOptions = {}): Promise<Game> {
    return this.http.post<Game>(
      "/games",
      {
        slug: input.slug,
        title: input.title,
        tagline: input.tagline,
        description: input.description,
        content_warnings: input.contentWarnings ?? [],
        captcha: input.captcha,
      },
      options,
    );
  }

  /** `PATCH /games/:slug`. */
  async update(slug: string, input: UpdateGameInput, options: RequestOptions = {}): Promise<Game> {
    return this.http.patch<Game>(
      path(slug),
      {
        title: input.title,
        tagline: input.tagline,
        description: input.description,
        content_warnings: input.contentWarnings,
        external_links: input.externalLinks,
        connect_src: input.connectSrc,
        isolated: input.isolated,
        oauth_application_id: input.oauthApplicationId,
      },
      options,
    );
  }

  /** `DELETE /games/:slug`. A game nobody played is deleted; otherwise it becomes `removed`. */
  async delete(slug: string, options: RequestOptions = {}): Promise<void> {
    await this.http.delete<void>(path(slug), options);
  }

  /** `POST /games/:slug/submit` - asks for review. One pending game at a time. */
  async submit(slug: string, options: RequestOptions = {}): Promise<Game> {
    return this.http.post<Game>(`${path(slug)}/submit`, {}, options);
  }

  /**
   * `PUT /games/:slug/achievements` - replaces the whole list (at most 100).
   * An achievement that has unlocks cannot be dropped (it becomes retired) and
   * its points cannot change (`409 achievement_locked`).
   */
  async putAchievements(
    slug: string,
    achievements: readonly GameAchievementInput[],
    options: RequestOptions = {},
  ): Promise<GameAchievementDefinition[]> {
    return this.http.put<GameAchievementDefinition[]>(
      `${path(slug)}/achievements`,
      {
        achievements: achievements.map((a, index) => ({
          key: a.key,
          names: a.names,
          descriptions: a.descriptions,
          points: a.points,
          secret: a.secret ?? false,
          unlock_by: a.unlockBy,
          min_session_seconds: a.minSessionSeconds ?? 0,
          progress_max: a.progressMax ?? null,
          position: a.position ?? index,
          retired: a.retired ?? false,
          icon: a.icon,
        })),
      },
      options,
    );
  }

  /** `DELETE /games/:slug/players/:userId/achievements/:key` - takes an achievement back. */
  async revokeAchievement(slug: string, userId: Id, key: string, options: RequestOptions = {}): Promise<void> {
    await this.http.delete<void>(
      `${path(slug)}/players/${encodeURIComponent(userId)}/achievements/${encodeURIComponent(key)}`,
      options,
    );
  }
}
