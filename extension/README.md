# Extension

Chrome Manifest V3, plain JavaScript, no build step.

- **Load it:** `chrome://extensions` → Developer mode → **Load unpacked** → pick this `extension/` folder.
- **Settings:** right-click the extension's icon → Options (or the **Settings** link in the side panel). Enter the server address and access key, then **Test connection**. Chrome asks once for access to that one server address.
- **Mock server:** `bun extension/dev/mock-server.ts` serves docs/API.md on `http://localhost:8787` with the key `dev-key`. Put `[mock:<scenario>]` in the selected text to pick a scenario (see `SCENARIOS` in the file). `MOCK_CLAUDE=signed_out` makes `/health` report a signed-out Claude.
- **Tests:** `bun test extension` (unit tests for `lib/` and contract tests for the mock).

Layout: `lib/` holds the logic (plain modules, unit-tested), `background.js` is the service worker (menus, opening the panel), `panel/` is the side panel, `options/` the settings page, `dev/` dev-only tools (not part of the extension zip), `test/` the tests.

## Permissions

| Permission | Why |
|---|---|
| `contextMenus` | The **Fact Check** and **Fact Check image** right-click items. |
| `sidePanel` | Results show in Chrome's side panel. |
| `storage` | Saves the server address and access key in `chrome.storage.local` (nothing else). |
| optional host access (`https://*/*`, `http://localhost/*`, `http://127.0.0.1/*`) | Requested at runtime for **the one server address you enter**, so the extension can call your server. Nothing is granted at install. Plain HTTP is accepted only for `localhost`, for the mock server. |
