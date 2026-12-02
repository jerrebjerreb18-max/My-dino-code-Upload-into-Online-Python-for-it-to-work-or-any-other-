# Potential Millionaires ER:LC dashboard

The website stays on GitHub Pages. A Cloudflare Worker provides the private API for Discord sign-in, current server-role checks, moderator access, and ER:LC commands. Private credentials are stored as GitHub Actions secrets and Cloudflare Worker secrets; they are never committed to the public website.

## One-time setup

### 1. Add GitHub Actions secrets

Open the repository's **Settings → Secrets and variables → Actions → New repository secret**. Add these names and values:

| Secret name | Value |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | Cloudflare API token with **Workers Scripts: Edit**, **D1: Read**, and **D1: Edit** permissions for the account. |
| `CLOUDFLARE_ACCOUNT_ID` | The Cloudflare account ID. |
| `DISCORD_BOT_TOKEN` | The bot token from the Discord Developer Portal. |
| `DISCORD_OAUTH_CLIENT_SECRET` | The OAuth client secret for application `1568360900648243281`. |
| `ERLC_KEY_ENCRYPTION_SECRET` | A private random value at least 32 characters long. Keep a secure backup; losing it makes the encrypted ER:LC key unreadable. |
| `TURNSTILE_SECRET_KEY` | The secret key from your Cloudflare Turnstile widget. This is saved as a GitHub Actions secret and deployed as a private Worker secret. |

Do not paste these values into chat or into a repository file. The ER:LC server key is entered later in the dashboard and is encrypted by the Worker before database storage.

### Cloudflare Turnstile setup

Create a **Managed** Turnstile widget and allow only `potentialmillionaires.xyz` and `www.potentialmillionaires.xyz`. Put its public site key in `TURNSTILE_SITE_KEY` under `[vars]` in `worker/wrangler.toml`. Save the widget secret as the GitHub Actions repository secret `TURNSTILE_SECRET_KEY`. The deploy workflow installs that secret in the Worker and refuses to report the backend ready until both keys are present. Never put the secret in a website file, commit, or chat. The Worker verifies each single-use token server-side and checks the expected hostname and action.

### 2. Deploy from GitHub

Open **Actions → Deploy ERLC backend and website → Run workflow**, choose the `main` branch, and start it. The workflow creates or reuses the D1 database, applies its schema, deploys the Worker with the private secrets, checks the live health and Discord login URL endpoints, writes the public Worker URL to `dashboard-config.js`, and publishes the website.

The workflow summary prints the exact Discord OAuth redirect URI after the backend is deployed.

### 3. Update the Discord OAuth redirect

In the Discord Developer Portal for application `1568360900648243281`, open **OAuth2 → Redirects**. Remove the old Apps Script callback and add the exact Worker callback printed in the successful GitHub Actions run. Save the application settings.

The dashboard uses `identify` and `guilds` to show the Discord servers the signed-in user shares with the bot. Under **Bot → Privileged Gateway Intents**, enable **Server Members Intent** for the bot's member events. Set `DISCORD_GUILD_ID` to the home guild's ID. Each additional server must install the same bot and connect its own ER:LC server in the dashboard.

### 4. Sign in

Open [https://potentialmillionaires.xyz/dashboard.html](https://potentialmillionaires.xyz/dashboard.html) over HTTPS and reload. The button should prepare a Discord authorization link. After Discord redirects back, the Worker verifies server membership. Moderator access still requires a valid join code and owner approval.

## Security and behavior

- The website contains only the public Worker origin. Bot, OAuth, encryption, and ER:LC keys are never placed in GitHub Pages files.
- Discord OAuth requests `identify` and `guilds`. Session tokens and one-time OAuth state are stored as SHA-256 hashes in D1 and expire.
- The Worker checks current membership and role grants in the selected guild on each protected request. The session keeps the filtered server list for up to six hours. The OAuth access token is discarded following sign-in.
- The home server owner can manage legacy join codes and moderator approvals. Members with Manage Server can assign ER:LC permissions to existing Discord roles and configure optional Discord-only logs for that server. A log destination must be a private text channel visible to the administrator and writable by the bot.
- Website moderation requires explicit confirmation, role authorization, and a per-guild cooldown. Website activity is never posted to Discord. The bot handles optional Discord activity logs in the corresponding guild.
- The Worker encrypts ER:LC keys in D1 using `ERLC_KEY_ENCRYPTION_SECRET`. Existing single-server keys are available only in the configured home guild. Connect the ER:LC integration in each additional guild.
- Discord and the dashboard use the same saved connection. The bot authenticates the internal bridge by signing bounded requests with the Discord bot token. The Worker rechecks membership and permissions and rejects duplicate mutation signatures. The bridge never returns the saved key.
- The CommunityDesk page works without an ER:LC connection. Members with Manage Server can switch leveling, raid protection, new shifts, and ticket AI on or off. Only an administrator may set the staff role and transcript archive. Create or choose a private text channel that denies View Channel for @everyone, explicitly allows one staff role, and gives the bot View Channel, Send Messages, Embed Links, Attach Files, and Read Message History. The bot also needs Manage Channels to open private tickets.

## Later deployments

Run **Actions → Deploy ERLC backend and website → Run workflow** again after changing Worker code, migrations, or secret values. Ordinary site updates continue to publish through the existing GitHub Pages workflow.
