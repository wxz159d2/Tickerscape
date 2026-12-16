# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in Tickerscape (for example: sandbox escape from a theme iframe, API key leakage, OS keyring misuse, or unintended brokerage endpoint access), **please report it privately** rather than opening a public GitHub issue.

- **Private Contact:** [Report a vulnerability](https://github.com/wxz159d2/Tickerscape/security/advisories/new) (visible only to you and the maintainers)
- Please include:
  - A clear description of the vulnerability and its potential impact.
  - Minimal steps to reproduce (using dummy/redacted values only).
  - Affected OS, platform, and commit hash or version.

## Important: Never Post Secrets or Account Data

When filing bug reports, feature requests, logs, or screenshots anywhere in this repository:

- **NEVER** paste API keys, API secrets, access tokens, `.env` files, or brokerage credentials.
- **NEVER** include personal account numbers, portfolio balances, or private holdings you do not want made public.
- If you accidentally post a key or token, **revoke and regenerate it immediately** with your data provider or broker.

## Security Design Guarantees

- **Local-First, Zero Relay:** Tickerscape has no backend server. API keys are stored encrypted in your operating system keyring (`Windows Credential Manager` / `macOS Keychain`) and are never written to `localStorage`, URLs, logs, or frontend memory after submission.
- **Theme Sandbox Isolation:** Themes run inside `<iframe sandbox="allow-scripts">` (opaque origin, no `allow-same-origin`) with CSP `connect-src 'none'`. Themes receive only normalized `0..1` visual parameters and event names — never prices, tickers, or keys.
- **Read-Only Brokerage Access:** For brokerage APIs capable of placing orders (such as SinoPac Shioaji), Tickerscape enforces a hard-coded read-only market-data endpoint allowlist and strongly recommends creating API keys with market-data-only permissions.
