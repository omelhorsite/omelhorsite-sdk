# Games and achievements

Games published on omelhorsite can give their players achievements. There are
three ways to unlock one, depending on where the game runs:

| the game runs                     | use                                        | credential                   |
|-----------------------------------|--------------------------------------------|------------------------------|
| in the browser, on the site       | `@omelhorsite/sdk/game` or `oms.js`        | none: the page holds it      |
| on your own server                | `OmsGameServer`                            | the game's key, `oms_game_…` |
| on a desktop, phone or terminal   | `oms.games.play()` with the device flow    | an OAuth token, `games:play` |

Each achievement is either `client` (any of the three may unlock it) or
`server` (only the key may). A game running in someone's browser can always be
made to call the bridge by hand, so give the achievements that matter
`unlock_by: "server"`.

## Web games: one line

```ts
import { unlock } from "@omelhorsite/sdk/game";

unlock("primeira-pedra");
```

That is all. The first call connects to the page that embeds the game; calls
made before the page answers wait for it. Nothing has to be awaited, and a
failure nobody handles is not reported as an unhandled rejection.

The rest of the API:

```ts
import { init, on, player, progress, ready, reportSize, unlock } from "@omelhorsite/sdk/game";

init({ debug: true });               // optional; logs to the console
ready();                             // the game has loaded: the page hides its loading screen
reportSize(1280, 720);               // the canvas's natural size
await progress("mil-bolachas", 340); // counters only go up; reaching the maximum unlocks
await player();                      // { signedIn: true, handle: "marta" }, nothing more
on("pause", () => game.pause());     // the page was hidden
on("resume", () => game.resume());
on("player", (p) => showName(p.handle));
```

`unlock` and `progress` resolve with the result (`newly` is `false` when it
was already unlocked) or reject with an `OmsGameBridgeError` whose `code` is:

- `not_signed_in`: nobody is signed in. The page keeps the achievement and
  sends it once they sign in.
- `too_early`: the session is younger than the achievement's
  `min_session_seconds`.
- `server_only`, `achievement_not_found`, `session_required`, `timeout`, or
  another API error code.

### Test mode

Outside the site (opened from a file, a local dev server, another page) the
bridge sends nothing and every call resolves `null`, so the game runs the same
without an account. It prints nothing unless `init({ debug: true })` is set.

The bridge only talks to a parent page on `https://omelhorsite.pt`,
`https://www.omelhorsite.pt`, `https://localhost`, `capacitor://localhost` or
`http://localhost:<port>`, and ignores messages from anywhere else.

### Without npm: `oms.js`

The same bridge as one small script that sets `window.OMS`. It is published at
`https://<games domain>/oms.js`, and also ships in the package as
`@omelhorsite/sdk/oms.js` if you would rather copy it into the build.

```html
<script src="https://<games domain>/oms.js"></script>
<script>OMS.unlock("primeira-pedra");</script>
```

### Godot

In the HTML5 export preset, put the script in **Head Include**:

```html
<script src="https://<games domain>/oms.js"></script>
```

Then, from GDScript:

```gdscript
func unlock(key: String) -> void:
    if OS.has_feature("web"):
        JavaScriptBridge.eval("OMS.unlock(%s)" % JSON.stringify(key))

func _ready() -> void:
    if OS.has_feature("web"):
        JavaScriptBridge.eval("OMS.ready()")
```

### Unity

Add the script to your WebGL template's `index.html`, then a plugin at
`Assets/Plugins/WebGL/Oms.jslib`:

```js
mergeInto(LibraryManager.library, {
  OmsUnlock: function (key) { OMS.unlock(UTF8ToString(key)); },
  OmsProgress: function (key, value) { OMS.progress(UTF8ToString(key), value); },
  OmsReady: function () { OMS.ready(); },
});
```

```csharp
using System.Runtime.InteropServices;

public static class Oms
{
#if UNITY_WEBGL && !UNITY_EDITOR
    [DllImport("__Internal")] public static extern void OmsUnlock(string key);
    [DllImport("__Internal")] public static extern void OmsProgress(string key, int value);
    [DllImport("__Internal")] public static extern void OmsReady();
#else
    public static void OmsUnlock(string key) {}
    public static void OmsProgress(string key, int value) {}
    public static void OmsReady() {}
#endif
}
```

## Your game's server

Create a key on the game's page (or with `oms.games.keys.create`); it is shown
once. Keep it on the server.

```ts
import { OmsGameServer, gameErrorCode } from "@omelhorsite/sdk";

const game = new OmsGameServer({ key: env.OMS_GAME_KEY });

await game.unlock(userId, "sal-gema");
await game.progress(userId, "pedras", 120);
const list = await game.playerAchievements(userId);
await game.revoke(userId, "sal-gema");
```

`userId` is the player's stable id, the `sub` of their id token. A key only
acts on people who have played the game at least once; anyone else is
`404 player_not_found`. A key can unlock `client` and `server` achievements,
at most 600 calls per minute.

## Desktop and other clients: the device flow

Link an OAuth application to the game (`oms.games.update(slug, {
oauthApplicationId })`), then sign the player in with the `games:play` scope.
A `games:play` token only works for the game its application is linked to.

```ts
import { Oms, gameErrorCode } from "@omelhorsite/sdk";

const anon = new Oms();
const grant = await anon.auth.device.start({ clientId, scope: "openid games:play" });
// show grant.verificationUriComplete ?? grant.verificationUri to the player
const tokens = await anon.auth.device.wait({ clientId, deviceCode: grant.deviceCode, ...grant });

const oms = anon.withTokenSet(tokens);
const play = await oms.games.play("cavernas"); // opens a session and keeps it alive
try {
  await play.unlock("primeira-pedra");
} catch (e) {
  if (gameErrorCode(e) === "too_early") later();
}
await play.end();
```

Unlocking needs an open session of the game (`409 session_required`), and an
achievement with `min_session_seconds` only unlocks once the session is that
old (`425 too_early`).

## Reading

```ts
const page = await oms.games.list({ q: "cavernas" });          // published games
const game = await oms.games.get("snake");
const all = await oms.games.achievements("snake", { locale: "en" });
const mine = await oms.games.userAchievements(userId, { game: "snake" });
const profile = await oms.account.byHandle("marta");
profile.achievements; // { count, points, games, ultra, showcase, recent }, or null if private
```

Each achievement carries `percent` (of the game's players) and `tier`: `new`
while the game has fewer than 20 players, then `common`, `uncommon`, `rare`
and `ultra`. A secret achievement you have not unlocked comes without its
name, description and icon.

Choose what your profile shows with `oms.account.update({ achievementsPublic,
achievementsShowcase: ["snake/cobra-de-vinte"] })`.

## Publishing

All of this needs `games:write` on an OAuth token, or a session.

```ts
await oms.games.create({ slug: "cavernas", title: "Cavernas", tagline: "…", description: "…", captcha });
await oms.games.putAchievements("cavernas", [
  { key: "primeira-pedra", names: { pt: "Primeira pedra", en: "First stone" },
    descriptions: { pt: "Parte a primeira pedra." }, points: 5, unlockBy: "client" },
]);

const { build, upload } = await oms.games.builds.create("cavernas", {
  platform: "web", version: "1.0.0", fileName: "cavernas.zip", size, sha256,
});
// PUT the file to upload.url with upload.headers (or each multipart part)
await oms.games.builds.finish("cavernas", build.id);
// poll oms.games.builds.list("cavernas") until the build is "ready"
await oms.games.builds.publish("cavernas", build.id);
await oms.games.submit("cavernas");
```

Points are 5, 10, 15, 25, 50 or 100. Once anybody has unlocked an achievement
it cannot be deleted (only retired) and its points cannot change.
