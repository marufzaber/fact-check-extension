# Install and use Fact Check

For someone who already has a fact-check server. To set one up on Isomux, see "Set it up yourself on Isomux" in the README. It takes about 5 minutes. You need Google Chrome on a computer (Mac or Windows), your server address and your access key.

## 1. Download the extension

1. Open the latest release: <https://github.com/marufzaber/fact-check-extension/releases/latest>.
2. Under **Assets**, click **fact-check-extension.zip** to download it.
3. Unzip it: double-click the file on a Mac, or right-click it → **Extract All** on Windows.
4. Move the unzipped **fact-check-extension** folder somewhere you won't delete it, such as your Documents folder. Chrome loads the extension from this folder every time it starts.

## 2. Add it to Chrome

1. In Chrome's address bar, type `chrome://extensions` and press Enter.
2. Turn on **Developer mode** (the switch at the top right).
3. Click **Load unpacked** (top left).
4. Select the **fact-check-extension** folder from step 1 and click **Select** (or **Open**).
5. **Fact Check** now appears in the list. It has no toolbar button: you use it from the right-click menu.

Chrome may show a "Disable developer mode extensions" notice now and then. Click the ✕ to keep it. This is normal for extensions not installed from the Chrome Web Store.

## 3. Connect it to your server

1. Open Settings in one of two ways. The settings page opens in a new tab.
   - Select any text on a web page → right-click → **Fact Check**. The side panel says *"Set up the server address and access key in Settings"*: click **Settings**.
   - Or go to `chrome://extensions` → **Fact Check** → **Details** → **Extension options**.
2. **Server address:** `https://factcheck.<your-office>.isomux.app`, using your own office's name
3. **Access key:** paste the key you saved in your password manager.
4. Click **Save**. Chrome asks to **"Read and change all your data on all websites"**. That's Chrome's standard wording. The note under the Save button explains why: it's needed only to download an image you right-click, and the extension never reads pages. Click **Allow**. The page shows **Saved**.
   - If you click **Deny**, the settings page shows *"Chrome needs your permission to reach this server"*. Click its **Allow** button (this one is for your server only). Text checks then work. Image checks work only on sites that allow the download.
5. Click **Test connection**. You should see **Connected**.

| If you see | Do this |
|---|---|
| Wrong access key | Paste the key again. Check there's no space at either end. |
| Can't reach your fact-check server | Check the address starts with `https://`. If it's right, ask your Isomux agent to check the `fact-check` app, or repeat the README's root step. |
| The server's Claude sign-in needs renewing | Sign Claude in again on the Office-wide card under Isomux **Integrations → Model providers**. |
| Too many wrong access keys — try again in 10 minutes | Wait 10 minutes, then try again with the right key. |
| Chrome needs your permission to reach this server | Click **Allow** next to it. |
| Something went wrong — try again | Try the check once more. If it happens again, ask your Isomux agent to read the `fact-check` app's logs. |

## 4. Check something

**Text:** select a sentence or a whole post on any web page → right-click → **Fact Check**.

**Image** (meme, quote card, screenshot of a post): right-click the image → **Fact Check image**.

The side panel opens on the right and shows live steps ("Finding claims…", "Searching…", "Reading…"). Most checks finish in 10–20 seconds. The result shows:

- **The verdict:** ✅ Correct · ❌ Incorrect · ⚠️ Partly correct / misleading · ❔ Can't verify yet · 💬 Not checkable
- **Confidence:** High, Medium or Low
- **A short explanation**, always in English
- **Each claim** with its own verdict, up to 5 per check
- **Sources:** click one to open it in a new tab

You can start another check while one runs. Click **Cancel** on a card to stop it. Closing the side panel clears it and stops any check still running.

### Tips
- Include the post's date in your selection when you can. Claude can't open Facebook or Instagram pages, so "last week" means nothing without a date.
- Select between 15 and 5,000 characters. Longer posts: select the part you care about.
- 💬 means nobody could ever check it ("I ate rice", opinions, jokes, predictions). ❔ means it could be checked, but the evidence doesn't settle it yet.
- Read the sources for anything important, especially political topics. The verdict is a starting point, not the final word.
- Checks use your Claude plan, the same one as your Isomux agents. If you hit the limit, the panel tells you when it resets.

## 5. Ten-minute demo

**First time?** Also run the [real-Chrome checklist](../tests/manual/owner-chrome.md) once. It takes 10 steps, tells you what you should see at each one, and covers the parts automated tests can't reach.

Try these to see each kind of result. Paste the text into any page you can select from, such as a Google Doc or a note, or find a real post.

| # | Select this | Expect |
|---|---|---|
| 1 | Russia is the largest country in the world by area. | ✅ with sources |
| 2 | The Great Wall of China is visible from the Moon with the naked eye. | ❌ with sources |
| 3 | I ate rice this morning and it was the best breakfast ever. | 💬 *personal claim* and *opinion*, no sources |
| 4 | I visited Dhaka yesterday, and the Padma Bridge is 6.15 km long. | 💬 for the visit, ✅ for the bridge |
| 5 | পদ্মা সেতু বাংলাদেশের দীর্ঘতম সেতু। (Bangla: "Padma Bridge is the longest bridge in Bangladesh.") | A verdict explained in English |
| 6 | Right-click a meme or quote card with a statistic on it → **Fact Check image** | A verdict on the statistic |
| 7 | Hi | "Select a full sentence or claim to check" (nothing sent) |
| 8 | Start a check, then click **Cancel** | The card says Cancelled |

## Updating

The server updates itself. For a new extension version: download the new zip from the releases page, **delete everything inside** your fact-check-extension folder, unzip the new version into that same folder, then click the ↻ (reload) button on Fact Check in `chrome://extensions`. Your settings stay.

## Removing

In `chrome://extensions`, click **Remove** on Fact Check, then delete the folder.
