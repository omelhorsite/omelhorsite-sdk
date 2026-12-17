/** `bun test` coverage for `oms.games`, `oms.admin.games` and `OmsGameServer`: what goes on the wire. */

import { describe, expect, test } from "bun:test";

import { Oms } from "../src/client";
import { OmsApiError } from "../src/errors";
import { OMS_SCOPES } from "../src/auth/tokens";
import { OmsGameServer, gameErrorCode } from "../src/resources/games/index";

interface Sent {
  readonly method: string;
  readonly path: string;
  readonly query: Record<string, string>;
  readonly body: unknown;
  readonly auth: string | null;
}

function harness(reply: unknown = {}, status = 200): { sent: Sent[]; fetch: (input: string, init?: RequestInit) => Promise<Response> } {
  const sent: Sent[] = [];
  const fetch = async (input: string, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(input);
    const headers = new Headers(init.headers);
    sent.push({
      method: init.method ?? "GET",
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
      body: typeof init.body === "string" ? JSON.parse(init.body) : undefined,
      auth: headers.get("authorization"),
    });
    if (status === 204) return new Response(null, { status });
    return new Response(JSON.stringify(reply), { status, headers: { "content-type": "application/json" } });
  };
  return { sent, fetch };
}

function client(reply: unknown = {}, status = 200): { oms: Oms; sent: Sent[] } {
  const h = harness(reply, status);
  return { oms: new Oms({ baseUrl: "https://api.test", token: "tok", fetch: h.fetch, retry: false }), sent: h.sent };
}

describe("oms.games reading", () => {
  test("list sends q, first_party and a page", async () => {
    const { oms, sent } = client([]);
    await oms.games.list({ q: "cav", firstParty: false, pageSize: 20 });
    expect(sent[0]).toMatchObject({
      method: "GET",
      path: "/games",
      query: { q: "cav", first_party: "false", "modifiers[page]": "1:20" },
    });
  });

  test("mine, get, achievements with a locale, the owner view", async () => {
    const { oms, sent } = client([]);
    await oms.games.mine();
    await oms.games.get("cavernas");
    await oms.games.achievements("cavernas", { locale: "en" });
    await oms.games.achievements("cavernas");
    await oms.games.achievementDefinitions("cavernas");
    expect(sent.map((s) => [s.path, s.query])).toEqual([
      ["/games/mine", { "modifiers[page]": "1:50" }],
      ["/games/cavernas", {}],
      ["/games/cavernas/achievements", { locale: "en" }],
      ["/games/cavernas/achievements", {}],
      ["/games/cavernas/achievements", { edit: "1" }],
    ]);
  });

  test("userAchievements filters by game and locale", async () => {
    const { oms, sent } = client([]);
    await oms.games.userAchievements("u 1", { game: "snake", locale: "lv" });
    expect(sent[0]).toMatchObject({ path: "/users/u%201/achievements", query: { game: "snake", locale: "lv" } });
  });
});

describe("oms.games playing", () => {
  test("sessions, unlock and progress", async () => {
    const { oms, sent } = client({ id: "s1", started_at: "2026-12-17T00:00:00Z" });
    await oms.games.sessions.start("snake");
    await oms.games.sessions.heartbeat("snake", "s1");
    await oms.games.sessions.end("snake", "s1");
    await oms.games.unlock("snake", "primeira-maca", "s1");
    await oms.games.progress("cookie-clicker", "mil-bolachas", 40, "s1");
    expect(sent.map((s) => [s.method, s.path, s.body])).toEqual([
      ["POST", "/games/snake/sessions", {}],
      ["POST", "/games/snake/sessions/s1/heartbeat", {}],
      ["POST", "/games/snake/sessions/s1/end", {}],
      ["POST", "/games/snake/achievements/primeira-maca/unlock", { session_id: "s1" }],
      ["POST", "/games/cookie-clicker/achievements/mil-bolachas/progress", { session_id: "s1", value: 40 }],
    ]);
    expect(sent.every((s) => s.auth === "Bearer tok")).toBe(true);
  });

  test("play opens a session and unlocks inside it", async () => {
    const { oms, sent } = client({ id: "s9", started_at: "2026-12-17T00:00:00Z" });
    const play = await oms.games.play("snake", { heartbeatMs: 0 });
    await play.unlock("primeira-maca");
    await play.end();
    expect(sent.map((s) => [s.path, s.body])).toEqual([
      ["/games/snake/sessions", {}],
      ["/games/snake/achievements/primeira-maca/unlock", { session_id: "s9" }],
      ["/games/snake/sessions/s9/end", {}],
    ]);
  });

  test("gameErrorCode reads the body's error", async () => {
    const { oms } = client({ error: "too_early" }, 425);
    const error = await oms.games.unlock("snake", "cobra-de-vinte", "s1").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(OmsApiError);
    expect(gameErrorCode(error)).toBe("too_early");
    expect(gameErrorCode(new Error("x"))).toBeUndefined();
  });

  test("the scopes exist", () => {
    expect(OMS_SCOPES).toContain("games:play");
    expect(OMS_SCOPES).toContain("games:write");
  });
});

describe("oms.games owning", () => {
  test("create, update, delete, submit", async () => {
    const { oms, sent } = client({});
    await oms.games.create({ slug: "cavernas", title: "Cavernas", tagline: "t", description: "d", captcha: "c" });
    await oms.games.update("cavernas", { connectSrc: ["wss://x.example"], oauthApplicationId: null });
    await oms.games.delete("cavernas");
    await oms.games.submit("cavernas");
    expect(sent.map((s) => [s.method, s.path, s.body])).toEqual([
      [
        "POST",
        "/games",
        { slug: "cavernas", title: "Cavernas", tagline: "t", description: "d", content_warnings: [], captcha: "c" },
      ],
      ["PATCH", "/games/cavernas", { connect_src: ["wss://x.example"], oauth_application_id: null }],
      ["DELETE", "/games/cavernas", undefined],
      ["POST", "/games/cavernas/submit", {}],
    ]);
  });

  test("putAchievements fills the defaults in snake_case", async () => {
    const { oms, sent } = client([]);
    await oms.games.putAchievements("cavernas", [
      { key: "a", names: { pt: "A" }, descriptions: { pt: "a" }, points: 5, unlockBy: "client" },
      { key: "b", names: { pt: "B" }, descriptions: { pt: "b" }, points: 100, unlockBy: "server", progressMax: 10, minSessionSeconds: 60, secret: true },
    ]);
    expect(sent[0]).toMatchObject({ method: "PUT", path: "/games/cavernas/achievements" });
    expect(sent[0]!.body).toEqual({
      achievements: [
        { key: "a", names: { pt: "A" }, descriptions: { pt: "a" }, points: 5, secret: false, unlock_by: "client", min_session_seconds: 0, progress_max: null, position: 0, retired: false },
        { key: "b", names: { pt: "B" }, descriptions: { pt: "b" }, points: 100, secret: true, unlock_by: "server", min_session_seconds: 60, progress_max: 10, position: 1, retired: false },
      ],
    });
  });

  test("images, keys, builds, revoke", async () => {
    const { oms, sent } = client({});
    await oms.games.images.presign("g", { kind: "achievement", key: "a", contentType: "image/png", size: 10, sha256: "ab" });
    await oms.games.keys.list("g");
    await oms.games.keys.create("g", "prod");
    await oms.games.keys.revoke("g", "k1");
    await oms.games.builds.list("g");
    await oms.games.builds.create("g", { platform: "web", version: "1.0.0", fileName: "g.zip", size: 5, sha256: "cd" });
    await oms.games.builds.finish("g", "b1");
    await oms.games.builds.finish("g", "b2", [{ number: 1, etag: "e" }]);
    await oms.games.builds.publish("g", "b1");
    await oms.games.builds.delete("g", "b1");
    await oms.games.revokeAchievement("g", "u1", "a");
    expect(sent.map((s) => [s.method, s.path, s.body])).toEqual([
      ["POST", "/games/g/images", { kind: "achievement", key: "a", content_type: "image/png", size: 10, sha256: "ab" }],
      ["GET", "/games/g/keys", undefined],
      ["POST", "/games/g/keys", { label: "prod" }],
      ["DELETE", "/games/g/keys/k1", undefined],
      ["GET", "/games/g/builds", undefined],
      ["POST", "/games/g/builds", { platform: "web", version: "1.0.0", file_name: "g.zip", size: 5, sha256: "cd" }],
      ["POST", "/games/g/builds/b1/finish", {}],
      ["POST", "/games/g/builds/b2/finish", { parts: [{ number: 1, etag: "e" }] }],
      ["POST", "/games/g/builds/b1/publish", {}],
      ["DELETE", "/games/g/builds/b1", undefined],
      ["DELETE", "/games/g/players/u1/achievements/a", undefined],
    ]);
  });
});

describe("oms.admin.games", () => {
  test("queue and actions", async () => {
    const { oms, sent } = client([]);
    await oms.admin.games.list({ status: "pending" });
    await oms.admin.games.approve("g");
    await oms.admin.games.reject("g", "falta a capa");
    await oms.admin.games.verify("g");
    await oms.admin.games.approveBuild("g", "b1");
    await oms.admin.games.rejectBuild("g", "b1", "malware");
    await oms.admin.games.revokeAchievement("g", "u1", "a");
    expect(sent.map((s) => [s.method, s.path, s.body ?? s.query])).toEqual([
      ["GET", "/admin/games", { status: "pending", "modifiers[page]": "1:50" }],
      ["POST", "/admin/games/g/approve", {}],
      ["POST", "/admin/games/g/reject", { note: "falta a capa" }],
      ["POST", "/admin/games/g/verify", {}],
      ["POST", "/admin/games/g/builds/b1/approve", {}],
      ["POST", "/admin/games/g/builds/b1/reject", { note: "malware" }],
      ["DELETE", "/admin/games/g/players/u1/achievements/a", {}],
    ]);
  });
});

describe("OmsGameServer", () => {
  const KEY = `oms_game_${"a".repeat(64)}`;

  test("authenticates with the game key and speaks /game_api/v1", async () => {
    const h = harness({ newly: true });
    const game = new OmsGameServer({ key: KEY, baseUrl: "https://api.test", fetch: h.fetch });
    await game.unlock("u1", "sal-gema");
    await game.progress("u1", "pedras", 7);
    await game.playerAchievements("u1");
    await game.revoke("u1", "sal-gema");
    expect(h.sent.map((s) => [s.method, s.path, s.body])).toEqual([
      ["POST", "/game_api/v1/achievements/sal-gema/unlock", { user_id: "u1" }],
      ["POST", "/game_api/v1/achievements/pedras/progress", { user_id: "u1", value: 7 }],
      ["GET", "/game_api/v1/players/u1/achievements", undefined],
      ["DELETE", "/game_api/v1/players/u1/achievements/sal-gema", undefined],
    ]);
    expect(h.sent.every((s) => s.auth === `Bearer ${KEY}`)).toBe(true);
  });

  test("refuses anything that is not a game key", () => {
    expect(() => new OmsGameServer({ key: "oms_stt_x" })).toThrow(TypeError);
  });

  test("player_not_found is readable", async () => {
    const h = harness({ error: "player_not_found" }, 404);
    const game = new OmsGameServer({ key: KEY, baseUrl: "https://api.test", fetch: h.fetch, retry: false });
    expect(gameErrorCode(await game.unlock("u2", "x").catch((e: unknown) => e))).toBe("player_not_found");
  });

  test("is exported from the main entry", async () => {
    const main = await import("../src/index");
    expect(main.OmsGameServer).toBe(OmsGameServer);
  });
});
