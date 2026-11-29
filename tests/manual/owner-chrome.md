# Owner's check in real Chrome (about 10 minutes)

Some things only show up in real Chrome on your own computer. Do these once, after installing Fact Check with `docs/INSTALL.md`. Each step says what you should see. If anything looks different, write down the step number and what you saw, then tell Connoisseur in Isomux.

These are the checks the automated tests can't do: criteria #1, #2, #3, #6 (a large image), #39, the permission prompt and a very long selection. Steps 5, 7 and 10 use 3 checks of your Claude plan in all.

| # | Do this | You should see |
|---|---|---|
| 1 | Install Fact Check from the release zip (INSTALL.md §1–2). Then open `chrome://extensions`. | **Fact Check** is in the list and switched on, with **no red "Errors" button**. (#39) |
| 2 | Open its settings (INSTALL.md §3). Enter the server address and your access key, click **Save**, and in Chrome's prompt click **Deny**. | The settings page says **"Chrome needs your permission to reach this server"**, with an **Allow** button below it. |
| 3 | Click that **Allow** button. Chrome asks again, this time naming only your server's address. Click **Allow**. Then click **Test connection**. | **Connected**. |
| 4 | Click **Save** again. Chrome asks to **"Read and change all your data on all websites"**. Click **Allow**. | **Saved**. (This permission is only used to download an image you right-click.) |
| 5 | Open any news article. Select one full sentence, right-click it, and choose **Fact Check**. | The menu shows **Fact Check** (#1). The side panel opens **straight away (within about 1 second)** with a card saying **Checking…** (#3). Live steps follow, then a verdict. |
| 6 | On the same page, right-click a photo. Then click an empty spot so nothing is selected, and right-click blank space. | On the photo: **Fact Check image**. On blank space with nothing selected: **neither** Fact Check item. (#2) If **Fact Check image** doesn't appear on that photo, try another one (some sites hide photos under a link or draw them as a background), or use step 7's photo. |
| 7 | Open this photo (4.9 MB, just under the 5 MB limit): <https://upload.wikimedia.org/wikipedia/commons/2/28/Sunset_over_Auckland.jpg>. Right-click the photo itself → **Fact Check image**. | A card that says **Checking…** and then finishes with a result. A sunset makes no claims, so 💬 or ❔ is fine. It must **not** say "Can't read this image". (#6, the full path through your server) |
| 8 | Open this photo (6.0 MB, over the limit): <https://upload.wikimedia.org/wikipedia/commons/2/27/Sunset_overPalani_Hills_WLS.jpg>. Right-click it → **Fact Check image**. | Within a few seconds: **"Can't read this image — try a screenshot"**. Nothing is checked. (#6) |
| 9 | Open a long Wikipedia article (for example <https://en.wikipedia.org/wiki/Bangladesh>). Press **Ctrl+A** (**⌘A** on a Mac) to select the whole page, right-click the selection → **Fact Check**. | **"Selection too long (N / 5,000 characters) — select a smaller part"**, where N is a number well over 5,000. **Write N down**: it shows whether Chrome passes a long selection whole. (#5) |
| 10 | Close the side panel and open it again by starting a new check. | The earlier cards are gone. Only the new check shows. (#22) |

When you're done, tell Connoisseur "all 10 as expected", or list the step numbers that differed and what you saw.

## Results

- **2026-11-29, Owner, real Chrome:** all 10 steps as expected ("All matched", answered to Connoisseur's Isomux Ask `bf0cc6fa` at 21:56Z, relayed to QA).
  - The extension is byte-identical in v0.1.1 and v0.1.2: same zip sha256 `b484dc6c…`, manifest 0.1.1, no change under `extension/`. So the result holds for either release.
  - The server for steps 5, 7 and 8 was the deployed `main` (`f91f7e4`, v0.1.2 plus #71 and #77).
  - **Step 9:** N wasn't reported. "As expected" means the "Selection too long (N / 5,000 characters)" message appeared with N well over 5,000, so Chrome passed the long selection on well past the limit. The exact N is unknown. #5 doesn't depend on it.
