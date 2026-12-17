/** `bun test` coverage for `@omelhorsite/sdk/game`: the postMessage bridge, against a simulated page. */

import { afterEach, describe, expect, test } from "bun:test";

import {
  GameBridge,
  OmsGameBridgeError,
  isGameBridgeParentOrigin,
  type GameBridgeMessageEvent,
  type GameBridgeOptions,
  type GameBridgeWindow,
} from "../src/game/index";

const SITE = "https://omelhorsite.pt";

interface Posted {
  readonly message: Record<string, unknown>;
  readonly target: string;
}

function world(overrides: Partial<{ parent: unknown; protocol: string; ancestor: string }> = {}) {
  const posted: Posted[] = [];
  const listeners = new Set<(event: GameBridgeMessageEvent) => void>();
  const parent = { postMessage: (message: unknown, target: string) => posted.push({ message: message as Record<string, unknown>, target }) };
  const win = {
    parent: "parent" in overrides ? overrides.parent : parent,
    location: {
      protocol: overrides.protocol ?? "https:",
      ...(overrides.ancestor === undefined ? {} : { ancestorOrigins: { length: 1, 0: overrides.ancestor } }),
    },
    addEventListener: (_: "message", fn: (event: GameBridgeMessageEvent) => void) => listeners.add(fn),
    removeEventListener: (_: "message", fn: (event: GameBridgeMessageEvent) => void) => listeners.delete(fn),
  } as unknown as GameBridgeWindow;
  const deliver = (data: unknown, origin = SITE, source: unknown = parent): void => {
    for (const fn of listeners) fn({ data, origin, source });
  };
  const hello = (origin = SITE): void => {
    const id = posted.find((p) => p.message["type"] === "hello")!.message["id"];
    deliver({ oms: 1, re: id, ok: true, result: { player: { signedIn: true, handle: "marta" }, game: { slug: "cavernas" } } }, origin);
  };
  const last = (type: string): Record<string, unknown> => [...posted].reverse().find((p) => p.message["type"] === type)!.message;
  return { win, posted, deliver, hello, last, listeners };
}

const bridges: GameBridge[] = [];
function make(win: GameBridgeWindow, options: GameBridgeOptions = {}): GameBridge {
  const bridge = new GameBridge({ window: win, ...options });
  bridges.push(bridge);
  return bridge;
}
afterEach(() => {
  for (const b of bridges.splice(0)) b.close();
});

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("handshake", () => {
  test("says hello to the parent and queues calls until it answers", async () => {
    const w = world();
    const bridge = make(w.win);
    expect(w.posted[0]!.message).toEqual({ oms: 1, id: "1", type: "hello", version: 1 });
    expect(w.posted[0]!.target).toBe("*");

    const unlocked = bridge.unlock("primeira-pedra");
    expect(w.posted.some((p) => p.message["type"] === "unlock")).toBe(false);

    w.hello();
    expect(bridge.state).toBe("connected");
    const sent = w.last("unlock");
    expect(sent).toMatchObject({ oms: 1, type: "unlock", key: "primeira-pedra" });
    expect(w.posted.find((p) => p.message === sent)!.target).toBe(SITE);

    const result = { newly: true, achievement: { key: "primeira-pedra" }, game: { slug: "cavernas" } };
    w.deliver({ oms: 1, re: sent["id"], ok: true, result });
    expect(await unlocked).toEqual(result as never);
  });

  test("announces the player from the hello", () => {
    const w = world();
    const bridge = make(w.win);
    const seen: unknown[] = [];
    bridge.on("player", (p) => seen.push(p));
    w.hello();
    expect(seen).toEqual([{ signedIn: true, handle: "marta" }]);
  });

  test("a queued resize is sent after the hello", () => {
    const w = world();
    const bridge = make(w.win);
    bridge.reportSize(800, 600);
    w.hello();
    expect(w.last("resize")).toEqual({ oms: 1, type: "resize", width: 800, height: 600 });
  });
});

describe("origins", () => {
  test("the allowlist", () => {
    for (const o of [SITE, "https://www.omelhorsite.pt", "https://localhost", "capacitor://localhost", "http://localhost", "http://localhost:3000"]) {
      expect(isGameBridgeParentOrigin(o)).toBe(true);
    }
    for (const o of ["https://evil.example", "http://omelhorsite.pt", "https://omelhorsite.pt.evil.example", "http://localhost.evil.example", "null"]) {
      expect(isGameBridgeParentOrigin(o)).toBe(false);
    }
  });

  test("ignores a hello answer from another origin or another window", () => {
    const w = world();
    const bridge = make(w.win);
    w.hello("https://evil.example");
    expect(bridge.state).toBe("handshake");
    const id = w.posted[0]!.message["id"];
    w.deliver({ oms: 1, re: id, ok: true, result: {} }, SITE, {});
    expect(bridge.state).toBe("handshake");
  });

  test("once connected, only the connected origin is heard", async () => {
    const w = world();
    const bridge = make(w.win);
    w.hello("http://localhost:3000");
    const p = bridge.player();
    const id = w.last("player")["id"];
    w.deliver({ oms: 1, re: id, ok: true, result: { signedIn: false, handle: null } }, SITE);
    w.deliver({ oms: 1, re: id, ok: true, result: { signedIn: true, handle: "x" } }, "http://localhost:3000");
    expect(await p).toEqual({ signedIn: true, handle: "x" });
  });

  test("an embedding page outside the list means test mode at once", async () => {
    const w = world({ ancestor: "https://evil.example" });
    const bridge = make(w.win);
    expect(bridge.state).toBe("test");
    expect(w.posted).toHaveLength(0);
    expect(await bridge.unlock("x")).toBeNull();
  });
});

describe("test mode", () => {
  test("no parent, a file, or no window", async () => {
    const top = world();
    (top.win as { parent: unknown }).parent = top.win;
    for (const win of [world({ parent: null }).win, world({ protocol: "file:" }).win, top.win]) {
      const bridge = make(win);
      expect(bridge.state).toBe("test");
      expect(await bridge.unlock("x")).toBeNull();
      expect(await bridge.progress("x", 3)).toBeNull();
      expect(await bridge.player()).toBeNull();
    }
    const original = (globalThis as { window?: unknown }).window;
    delete (globalThis as { window?: unknown }).window;
    try {
      expect(make(undefined as never).state).toBe("test");
    } finally {
      if (original !== undefined) (globalThis as { window?: unknown }).window = original;
    }
  });

  test("a page that never answers resolves the queue with null", async () => {
    const w = world();
    const bridge = make(w.win, { handshakeMs: 30 });
    const pending = bridge.unlock("x");
    expect(await pending).toBeNull();
    expect(bridge.state).toBe("test");
  });

  test("prints nothing unless debug is on", async () => {
    const original = console.info;
    const lines: unknown[][] = [];
    console.info = (...args: unknown[]) => void lines.push(args);
    try {
      await make(world({ parent: null }).win).unlock("x");
      expect(lines).toHaveLength(0);
      await make(world({ parent: null }).win, { debug: true }).unlock("x");
      expect(lines.length).toBeGreaterThan(0);
      expect(lines[0]![0]).toBe("[OMS]");
    } finally {
      console.info = original;
    }
  });
});

describe("answers", () => {
  test("an error answer rejects with its code", async () => {
    const w = world();
    const bridge = make(w.win);
    w.hello();
    const p = bridge.unlock("cobra-de-vinte");
    w.deliver({ oms: 1, re: w.last("unlock")["id"], ok: false, error: { code: "not_signed_in", message: "Sign in" } });
    const error = await p.catch((e: unknown) => e);
    expect(error).toBeInstanceOf(OmsGameBridgeError);
    expect((error as OmsGameBridgeError).code).toBe("not_signed_in");
    expect((error as OmsGameBridgeError).message).toBe("Sign in");
  });

  test("a call nobody answers times out", async () => {
    const w = world();
    const bridge = make(w.win, { timeoutMs: 20 });
    w.hello();
    const error = await bridge.progress("x", 1).catch((e: unknown) => e);
    expect((error as OmsGameBridgeError).code).toBe("timeout");
  });

  test("a rejection nobody awaits is not unhandled", async () => {
    const w = world();
    const bridge = make(w.win);
    w.hello();
    let unhandled = 0;
    const onUnhandled = () => void (unhandled += 1);
    const host = (globalThis as unknown as { process: { on(e: string, f: () => void): void; off(e: string, f: () => void): void } }).process;
    host.on("unhandledRejection", onUnhandled);
    try {
      void bridge.unlock("x");
      w.deliver({ oms: 1, re: w.last("unlock")["id"], ok: false, error: { code: "too_early", message: "" } });
      await tick();
      await tick();
      expect(unhandled).toBe(0);
    } finally {
      host.off("unhandledRejection", onUnhandled);
    }
  });

  test("ready, and events from the page", async () => {
    const w = world();
    const bridge = make(w.win);
    w.hello();
    const ready = bridge.ready();
    w.deliver({ oms: 1, re: w.last("ready")["id"], ok: true });
    await ready;

    const events: string[] = [];
    const off = bridge.on("pause", () => events.push("pause"));
    bridge.on("resume", () => events.push("resume"));
    bridge.on("player", (p) => events.push(`player:${p.handle}`));
    w.deliver({ oms: 1, type: "pause" });
    w.deliver({ oms: 1, type: "resume" });
    w.deliver({ oms: 1, type: "player", player: { signedIn: true, handle: "rui" } });
    off();
    w.deliver({ oms: 1, type: "pause" });
    w.deliver({ type: "pause" });
    expect(events).toEqual(["pause", "resume", "player:rui"]);
  });
});

describe("module functions", () => {
  test("unlock works with no setup and resolves null outside a frame", async () => {
    const mod = await import("../src/game/index");
    expect(await mod.unlock("primeira-pedra")).toBeNull();
    expect(mod.init({ debug: false }).state).toBe("test");
  });

  test("oms.js puts the same API on window.OMS", async () => {
    await import("../src/game/global");
    const api = (globalThis as { OMS?: Record<string, unknown> }).OMS!;
    expect(Object.keys(api).sort()).toEqual(["init", "on", "player", "progress", "ready", "reportSize", "unlock"]);
  });
});
