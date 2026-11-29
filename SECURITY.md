# Security

## Reporting a problem
Please **don't open a public issue** for security problems. Use GitHub's private reporting: the **Security** tab → **Report a vulnerability**.

## How this project protects you
- The extension stores only your server address and access key. It never sees a Claude credential.
- Claude Code runs on your own server, unmodified, with only web search, web page reading and reading that check's own image. It can't run commands or touch files, so text in a post can't take control of it.
- Wrong access keys are rate-limited.
- CI holds no secrets, and a secret scan runs on every change.
- Text you check goes only to your own server and to Anthropic. Results are never stored. The server's short-lived log notes only which tools ran and which sites were read, never your text or the search words.
