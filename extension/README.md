# Extension

Chrome Manifest V3, plain JavaScript, no build step.

- **Load it:** `chrome://extensions` → Developer mode → **Load unpacked** → pick this `extension/` folder.
- **Settings:** right-click the extension's icon → Options (or the **Settings** link in the side panel). Enter the server address and access key, then **Test connection**. Chrome asks once for access to that one server address.
- **Mock server:** `bun extension/dev/mock-server.ts` serves docs/API.md on `http://127.0.0.1:8787` with the key `dev-key`. Put `[mock:<scenario>]` in the selected text to pick a scenario (see `SCENARIOS` in the file). `MOCK_CLAUDE=signed_out` makes `/health` report a signed-out Claude.
- **Zip:** `make package` builds `dist/fact-check-extension.zip` and its `.sha256`, leaving out `dev/`, `test/` and this README. Every green build of `main` keeps it as a CI artifact, and each `v*` tag attaches it to a GitHub Release.
- **Tests:** `bun test extension` (unit tests for `lib/` and contract tests for the mock).

Layout: `lib/` holds the logic (plain modules, unit-tested), `background.js` is the service worker (menus, opening the panel), `panel/` is the side panel, `options/` the settings page, `dev/` dev-only tools (not part of the extension zip), `test/` the tests.

## Permissions

| Permission | Why |
|---|---|
| `contextMenus` | The **Fact Check** and **Fact Check image** right-click items. |
| `sidePanel` | Results show in Chrome's side panel. |
| `storage` | Saves the server address and access key in `chrome.storage.local` (nothing else). |
| optional host access (`https://*/*`, `http://*/*`) | Nothing is granted at install. **Save** asks once for the server's address plus image downloads ("Needed only to download an image you right-click. The extension never reads pages."). It's used only to call your server and to download the one image you right-click (GET, no cookies, 5 MB cap, PNG/JPEG/WebP/GIF). There are no content scripts. If you decline, settings still save, an **Allow** button asks for the server alone, and images download only from hosts that permit it. |
