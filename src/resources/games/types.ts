/** The records the games endpoints answer with. */

import type { Id, Timestamp } from "../../types";

/** Where a game is in its life. Only `published` games are listed publicly. */
export type GameStatus = "draft" | "pending" | "published" | "hidden" | "removed";

/** The only content warnings a game may carry. */
export const GAME_CONTENT_WARNINGS = Object.freeze([
  "violence",
  "blood",
  "language",
  "fear",
  "gambling",
  "alcohol",
] as const);

/** One of {@link GAME_CONTENT_WARNINGS}. */
export type GameContentWarning = (typeof GAME_CONTENT_WARNINGS)[number];

/** Platforms a build can target. */
export type GamePlatform = "web" | "windows" | "macos" | "linux" | "android";

/** A store page or other place the game lives outside the site. */
export interface GameExternalLink {
  /** Free-form platform name, e.g. `"ios"` or `"steam"`. */
  readonly platform: string;
  readonly url: string;
}

/** Who published a game. */
export interface GameOwner {
  readonly id: Id;
  readonly handle: string;
  readonly name: string;
}

/**
 * A game.
 *
 * `review_note`, `connect_src` and `oauth_application_id` are present only on
 * the owner's view (`games.mine()`, and `games.get()` when you own it) and on
 * the administrator queue.
 */
export interface Game {
  readonly id: Id;
  /** `[a-z0-9-]`, at most 48 characters. Also the web game's subdomain. */
  readonly slug: string;
  readonly title: string;
  readonly tagline: string;
  readonly description: string;
  /** `null` for the site's own games. */
  readonly owner: GameOwner | null;
  readonly first_party: boolean;
  readonly status: GameStatus;
  /** A trusted publisher: edits skip review and download builds skip approval. */
  readonly verified: boolean;
  readonly content_warnings: GameContentWarning[];
  readonly icon_url: string | null;
  readonly cover_url: string | null;
  /** `https://<slug>.<games domain>/`, or `null` while there is no live web build. */
  readonly play_url: string | null;
  /** Served cross-origin isolated (needed for threads in some engines). */
  readonly isolated: boolean;
  readonly platforms: GamePlatform[];
  readonly external_links: GameExternalLink[];
  /** People who started at least one session. The owner is not counted. */
  readonly players_count: number;
  readonly achievements_count: number;
  readonly points_total: number;
  readonly published_at: Timestamp | null;
  readonly updated_at: Timestamp;
  /** What a reviewer wrote on the last decision. Owner and administrators only. */
  readonly review_note?: string | null;
  /** Extra hosts the web build may connect to (multiplayer). Owner and administrators only. */
  readonly connect_src?: string[];
  /** The OAuth client whose `games:play` tokens may play this game. Owner and administrators only. */
  readonly oauth_application_id?: number | null;
  /** Builds waiting for review. Administrator queue only. */
  readonly pending_builds?: GameBuild[];
}

/** The three keys an achievement uses to name its game. */
export interface GameRef {
  readonly slug: string;
  readonly title: string;
  readonly icon_url: string | null;
}

/** Locales an achievement can be read in. Anything else falls back to `pt`. */
export type GameLocale = "pt" | "en" | "lv";

/** Texts keyed by locale. `pt` is required; the others fall back to it. */
export interface GameLocalizedText {
  readonly pt: string;
  readonly en?: string;
  readonly lv?: string;
}

/**
 * Rarity bucket. `new` while the game has fewer than 20 players; then
 * `common` from 20 %, `uncommon` from 5 %, `rare` from 1 %, `ultra` below 1 %.
 */
export type GameAchievementTier = "new" | "common" | "uncommon" | "rare" | "ultra";

/** Who may unlock an achievement: the player's client too, or only the game's server. */
export type GameAchievementUnlockBy = "client" | "server";

/** Allowed values for {@link GameAchievement.points}. */
export const GAME_ACHIEVEMENT_POINTS = Object.freeze([5, 10, 15, 25, 50, 100] as const);

/** One of {@link GAME_ACHIEVEMENT_POINTS}. */
export type GameAchievementPoints = (typeof GAME_ACHIEVEMENT_POINTS)[number];

/**
 * An achievement, resolved for one locale and seen by one person.
 *
 * A secret achievement the viewer has not earned comes with `name`,
 * `description` and `icon_url` set to `null`.
 */
export interface GameAchievement {
  /** `[a-z0-9_-]`, at most 64 characters, unique within the game. */
  readonly key: string;
  readonly name: string | null;
  readonly description: string | null;
  readonly icon_url: string | null;
  readonly points: GameAchievementPoints;
  readonly secret: boolean;
  readonly unlock_by: GameAchievementUnlockBy;
  /** Set for counter achievements: reaching it unlocks. */
  readonly progress_max: number | null;
  readonly position: number;
  readonly unlocks_count: number;
  /** Share of players who have it, 0-100. `null` while the game has fewer than 20 players. */
  readonly percent: number | null;
  readonly tier: GameAchievementTier;
  /** No longer earnable; still shown on the profiles of people who have it. */
  readonly retired: boolean;
  /** When the viewer unlocked it, or `null` (also for anonymous viewers). */
  readonly unlocked_at: Timestamp | null;
  /** The viewer's counter, or `null`. */
  readonly progress: number | null;
}

/** The owner's editable view of an achievement, with every locale. */
export interface GameAchievementDefinition extends GameAchievement {
  readonly names: GameLocalizedText;
  readonly descriptions: GameLocalizedText;
  /** Seconds a play session must have lasted before this can be unlocked. */
  readonly min_session_seconds: number;
}

/** An achievement on someone's profile, with the game it belongs to. */
export interface GameUserAchievement extends GameAchievement {
  readonly game: GameRef;
}

/** What an unlock or a progress update answers. */
export interface GameUnlockResult {
  /** `false` when it was already unlocked; the call still succeeds. */
  readonly newly: boolean;
  /** After the call. On a progress update, `achievement.progress` is set. */
  readonly achievement: GameAchievement;
  readonly game: GameRef;
}

/**
 * The achievements block on a public profile (`account.byHandle`).
 * `null` there when the person keeps their achievements private.
 */
export interface GameAchievementsSummary {
  readonly count: number;
  readonly points: number;
  /** Games with at least one achievement. */
  readonly games: number;
  /** Achievements in the `ultra` tier. */
  readonly ultra: number;
  /** Up to three: the ones the person picked, or the rarest. */
  readonly showcase: GameUserAchievement[];
  /** Up to five, newest first. */
  readonly recent: GameUserAchievement[];
}

/** An open play session. */
export interface GameSession {
  readonly id: Id;
  readonly started_at: Timestamp;
}

/** One processing step of a build. */
export interface GameBuildCheck {
  readonly name: "archive" | "index" | "engine" | "hashes" | "storage" | "magic" | "apk_cert" | "scan";
  readonly status: "pending" | "ok" | "failed";
  readonly detail: string;
}

/** Where a build is. */
export type GameBuildStatus = "uploading" | "processing" | "ready" | "rejected" | "live" | "archived";

/** One uploaded version of a game for one platform. */
export interface GameBuild {
  readonly id: Id;
  readonly platform: GamePlatform;
  readonly version: string;
  readonly file_name: string;
  /** Bytes. */
  readonly size: number;
  /** Hex. */
  readonly sha256: string;
  readonly status: GameBuildStatus;
  readonly checks: GameBuildCheck[];
  /** Antivirus result for download builds; `null` for web builds. */
  readonly scan_status: "pending" | "clean" | "infected" | "error" | null;
  /** Administrator review for download builds; `null` when not needed. */
  readonly review_status: "pending" | "approved" | "rejected" | null;
  /** Signing certificate of an Android build. */
  readonly apk_cert_sha256: string | null;
  readonly engine: "godot" | "unity" | "emscripten" | "other" | null;
  /** Path on the API that redirects to the file, once live and approved. */
  readonly download_url: string | null;
  readonly created_at: Timestamp;
}

/** A single presigned `PUT`. Send the bytes with exactly these headers. */
export interface GameUploadTarget {
  readonly method: "PUT";
  readonly url: string;
  readonly headers: Record<string, string>;
}

/** A multipart upload: `PUT` each part to its URL and keep the `ETag` of each answer. */
export interface GameMultipartUpload {
  readonly multipart: {
    readonly upload_id: string;
    /** Bytes per part; the last one may be shorter. */
    readonly part_size: number;
    readonly parts: { readonly number: number; readonly url: string }[];
  };
}

/** What creating a build answers: the record and where to send the file. */
export interface GameBuildUpload {
  readonly build: GameBuild;
  readonly upload: GameUploadTarget | GameMultipartUpload;
}

/** What presigning an image answers. */
export interface GameImageUpload {
  /** `icon`, `cover` or `ach-<key>`. */
  readonly name: string;
  readonly upload: GameUploadTarget;
}

/** A server key. The secret itself is only ever shown by `keys.create`. */
export interface GameKey {
  readonly id: Id;
  readonly label: string;
  /** The first characters of the secret, e.g. `oms_game_7c1f`. */
  readonly prefix: string;
  readonly created_at: Timestamp;
  readonly last_used_at: Timestamp | null;
  readonly revoked_at: Timestamp | null;
}

/** A freshly created key, with its secret. Store it now; it is not shown again. */
export interface GameKeyWithSecret extends GameKey {
  /** `oms_game_<64 hex>`. */
  readonly key: string;
}

/** Error codes the games endpoints answer with in the body's `error` field. */
export const GAME_ERROR_CODES = Object.freeze([
  "achievement_not_found",
  "server_only",
  "session_required",
  "too_early",
  "wrong_client",
  "invalid_game_key",
  "player_not_found",
  "not_eligible",
  "achievement_locked",
] as const);

/** One of {@link GAME_ERROR_CODES}. */
export type GameErrorCode = (typeof GAME_ERROR_CODES)[number];
