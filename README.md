<div align="center">

# InstaWebMedia

### Restore Attached Photos, GIFs & Stickers in Instagram Web Comments

<!-- Language Switcher -->
<p>
  <a href="./README.md"><img src="https://img.shields.io/badge/Language-English-0095F6?style=for-the-badge" alt="English" /></a>
  <a href="./README_AR.md"><img src="./assets/badges/lang-ar-inactive.svg" alt="العربية" /></a>
</p>

<!-- Project Badges -->
<p>
  <a href="https://github.com/DEVTE544/InstaWebMedia/releases/latest"><img src="https://img.shields.io/github/v/release/DEVTE544/InstaWebMedia?style=flat-square&color=0095F6&label=Release" alt="Latest Release" /></a>
  <img src="https://img.shields.io/badge/Manifest_V3-Chromium_Extension-F7DF1E?style=flat-square&logo=javascript&logoColor=000" alt="Chromium Manifest V3 Extension" />
  <a href="./LICENSE"><img src="https://img.shields.io/github/license/DEVTE544/InstaWebMedia?style=flat-square&color=2ECC71&label=License" alt="MIT License" /></a>
</p>

<!-- Primary Action Buttons -->
<p>
  <a href="https://github.com/DEVTE544/InstaWebMedia/releases/latest"><img src="https://img.shields.io/badge/%E2%AC%87_Download-Latest_ZIP-0095F6?style=for-the-badge" alt="Download InstaWebMedia latest release" /></a>
  <a href="https://github.com/DEVTE544/InstaWebMedia/releases"><img src="https://img.shields.io/badge/Releases_%26_Changelog-1F2937?style=for-the-badge&logo=github&logoColor=white" alt="Releases & Changelog" /></a>
  <a href="https://github.com/DEVTE544/InstaWebMedia/issues"><img src="https://img.shields.io/badge/Report_Issue-ED4956?style=for-the-badge&logo=github&logoColor=white" alt="Report Issue" /></a>
</p>

<!-- Quick Navigation -->
<p>
  <a href="#features">Features</a> •
  <a href="#how-it-works">How It Works</a> •
  <a href="#installation">Installation</a> •
  <a href="#setup">Setup</a> •
  <a href="#security--privacy">Security</a> •
  <a href="#troubleshooting--faq">FAQ</a>
</p>

</div>

---

**InstaWebMedia** is an open-source Chromium **Manifest V3** extension that restores and renders **attached photos, GIFs, and stickers inside Instagram Web comments** (`www.instagram.com`), replacing the default *"Photo available on the app"* / *"الصورة متوفرة على التطبيق"* placeholder text.

## At a Glance

| Property | Value |
| :--- | :--- |
| **Architecture** | Chromium Manifest V3 (Background Service Worker + Declarative Net Request) |
| **Comments Endpoints** | `i.instagram.com/api/v1/media/{mediaId}/comments/`, `child_comments/`, `inline_child_comments/`, `stream_comments/` |
| **Authentication** | One-time Android CAA login on this computer (or advanced `Bearer IGT:2:...` paste) |
| **2FA Support** | Phone approval polling with backoff, Authenticator (`TOTP`), `WhatsApp`, `SMS`, and Backup codes |
| **UI Languages** | English (`EN`, default) & Arabic (`AR`) with live `LTR`/`RTL` toggle |
| **Update Checks** | Checks GitHub Releases every 12 hours + manual check button |
| **Dependencies** | Zero remote scripts, zero `eval`, zero WASM (local vanilla JS only) |
| **License** | MIT |

---

## Features

- **Automatic Comment Media Rendering:** Detects comment media placeholders (English & Arabic) and replaces them with the highest-resolution available image, GIF, or sticker.
- **Bilingual Flat UI (`EN` / `AR`):** Defaults to **English (`LTR`)** with a live **`EN | AR`** switcher on the Setup page. The popup, Setup page, error messages, and in-page controls follow the saved language and switch between `LTR` and `RTL`.
- **Built-In Lightbox Viewer:** Click any restored comment image to zoom in or open the full-resolution media in a new tab.
- **Replies & Pagination Support:** Fetches threaded replies (`inline_child_comments` / `child_comments`), targeted comments, `stream_comments`, and paginates via `next_min_id` / `min_id` (up to `6` pages per post).
- **Cookie-Isolated MV3 Requests:** Uses dynamic `declarativeNetRequest` header rules scoped strictly to the extension (`initiatorDomains: [chrome.runtime.id]`) plus `credentials: "omit"`, so requests to `i.instagram.com` and `b.i.instagram.com` never collide with your browser's web cookies.
- **Flexible Two-Factor Verification ("Try another way"):** Supports phone-app approval polling (sequential backoff from `7.5s` to `15s` with a delayed-notification hint after `25s`), **Authenticator app (`TOTP`)**, **WhatsApp**, **SMS**, and **8-digit backup codes**, while clearly distinguishing confirmed account methods from fallback guesses.
- **Smart Error Classification & Guidance:** Parses structured Bloks action errors and API responses without false positives, surfacing clear localized EN/AR messages for wrong passwords, account/IP blocks, checkpoints/suspended accounts, HTTP `429` rate limits, timeouts/network errors, invalid/expired 2FA codes, and denied phone approvals—while preventing unnecessary fallbacks to legacy login.
- **Connected Account Controls:** Shows the saved account in Setup and the popup, with **Pause**, **Resume**, **Disconnect** (revokes the session on Instagram's servers), and **Use another account**.
- **Session-Bounded Cache & Throttling:** Serialized request queue (`350ms` spacing), `15s` request timeout, automatic pause on `HTTP 401/403` (`token_expired`), `60s` cooldown on `HTTP 429`, and a bounded session cache (`MAX_CACHE_SIZE = 3000` in `chrome.storage.session`).
- **Automatic Update Detection:** Checks GitHub Releases (`api.github.com`) every 12 hours using SemVer comparison, displaying an unobtrusive notice with **Open release** and **Dismiss**, plus a manual **Check for updates** button in Setup.

---

## How It Works

On desktop browsers, `www.instagram.com` strips photo attachments from comment API responses server-side and returns only a `placeholder_text` field—even if Android headers are spoofed with a web session cookie (`:10:`).

**InstaWebMedia** solves this cleanly inside Manifest V3 in three steps:

1. **DOM & Context Detection:** A `MutationObserver` in the content script (`extension/content/instagram.js`) detects comment media placeholder nodes and extracts `mediaId`, `commentId`, and `parentCommentId`, then sends an allowlisted message to the background service worker.
2. **Cookie-Isolated Android API Fetch:** The background service worker applies dynamic `declarativeNetRequest` (`modifyHeaders`) rules scoped exclusively to extension `xmlhttprequest` calls targeting `i.instagram.com` and `b.i.instagram.com`—setting the Android `User-Agent` and stripping `origin`, `cookie`, and `sec-ch-ua*` headers—while calling `fetch()` with `credentials: "omit"` and an Android `Authorization: Bearer IGT:2:...` header. Web `:10:` sessions are rejected.
   ```text
   GET https://i.instagram.com/api/v1/media/{mediaId}/comments/?can_support_threading=true&permalink_enabled=true
   ```
3. **Media Extraction & Caching:** Reads candidates from:
   ```text
   comment.media_comment_info.media.image_versions2.candidates
   ```
   selects the highest resolution (ignoring profile avatars), stores results in a bounded `chrome.storage.session` cache (`MAX_CACHE_SIZE = 3000`), and renders them inline.

---

## Requirements

- A Chromium desktop browser: Chrome, Brave, or Edge.
- An Instagram account. A secondary account is recommended for public posts.

---

## Installation

### Option 1 — Download the Release Zip (Recommended)

1. Go to [**Releases (Latest)**](https://github.com/DEVTE544/InstaWebMedia/releases/latest) and download **`InstaWebMedia-extension.zip`**.
2. Extract the zip to a permanent folder (the extracted root contains `manifest.json`).
3. Open `chrome://extensions`, `brave://extensions`, or `edge://extensions`.
4. Enable **Developer mode**.
5. Click **Load unpacked** and select the extracted folder.
6. Pin **InstaWebMedia** to your toolbar for quick access.

### Option 2 — From Source (Developers)

1. Clone this repository.
2. Open `chrome://extensions`, `brave://extensions`, or `edge://extensions`.
3. Enable **Developer mode**.
4. Click **Load unpacked** and select the repository's `extension/` folder.

> [!NOTE]
> The previous Tampermonkey/Violentmonkey UserScript (`InstaWebMedia.user.js`) remains in the repository strictly as a frozen legacy archive and is no longer actively updated.

---

## Setup

> [!IMPORTANT]
> Browser web `sessionid` cookies (client type `:10:`) **do not work** against `i.instagram.com`. The extension creates or stores an Android session locally.

1. Open [instagram.com](https://www.instagram.com/) with the account you want to browse.
2. Click **Enable Photos** next to a comment placeholder, or open the extension popup and choose **Setup**.
3. Leave the username field empty until you type it yourself. A **secondary account** is recommended for loading comment photos on public posts.
4. Enter your password once (encrypted locally using bundled RSA PKCS#1 v1.5 + AES-256-GCM; the password is immediately discarded and never stored).
5. If Instagram requests 2FA verification:
   - **Phone approval:** Approve the request from **Notifications** inside the Instagram mobile app, or click **I approved on my phone**. If no notification arrives after ~25 seconds, Setup displays a delayed-notification hint.
   - **Try another way:** Click **Try another way** to switch between your account's verification methods (**Authenticator app**, **WhatsApp**, **SMS**, or **8-digit backup code**). Setup indicates whether the list was confirmed directly by Instagram or is a fallback list.
6. Once connected, Setup displays the saved account handle and controls:
   - **Pause / Resume:** Stop or resume loading comment photos without removing the saved session.
   - **Disconnect:** Removes the saved account locally **and** calls Instagram's logout endpoint (`POST /api/v1/accounts/logout/`) to end the session on the server. If Instagram does not confirm logout, Setup tells you where to revoke it in Accounts Center.
   - **Use another account:** Disconnects the current session so you can connect a different account.

You can keep browsing Instagram with your main account while the saved secondary account loads comment photos.

> [!WARNING]
> **Advanced Bearer paste:** If you manually paste an existing `Bearer IGT:2:...` token, clicking **Disconnect** or **Use another account** will also attempt to revoke that session on Instagram's servers.

---

## Security & Privacy

> [!CAUTION]
> **Never share your `Bearer IGT:2:...` token or commit it to GitHub.** Treat it exactly like a live login session cookie for your Instagram account.

- **Trusted-Context Storage Isolation:** Durable session state is stored in `chrome.storage.local` locked via `chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })`, keeping tokens inaccessible to content scripts and web pages. Ephemeral cache, `rateLimitUntil`, and pending 2FA context live in `chrome.storage.session`.
- **Content Script Message Allowlist:** The background service worker validates sender ID/URL and restricts `instagram.com` content script messages to a strict allowlist (`GET_STATUS`, `GET_COMMENT_MEDIA`, `OPEN_SETUP`, `CHECK_UPDATES`, `SKIP_UPDATE`, `OPEN_RELEASE`).
- **Strict Content Security Policy (CSP):** `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'` with explicit `connect-src` limited to `i.instagram.com`, `b.i.instagram.com`, and `api.github.com`. Zero remote scripts, zero `eval`, zero WASM, zero `innerHTML`, and zero inline styles.
- **Least-Privilege Permissions:** Requests only `storage` and `declarativeNetRequestWithHostAccess`—**no `cookies` permission**.
- **Password Handling & Session Revocation:** Passwords are encrypted locally and discarded immediately after the request. **Disconnect** actively revokes the Android session on Instagram's servers before clearing local storage.
- **Zero Sensitive Logging:** The extension never logs your token, password, `sessionid`, or raw Bloks payloads.

---

## Troubleshooting & FAQ

| Issue / Question | Cause & Solution |
| :--- | :--- |
| **No phone approval notification arrives** | Open the Instagram mobile app → **Notifications**, or wait ~25s for the delayed hint and click **Try another way** to switch to **WhatsApp**, **Authenticator app**, **SMS**, or a **backup code**. |
| **SMS verification code does not arrive** | Use **Try another way** and pick **WhatsApp**, **Authenticator app**, or a **backup code** directly from the method list. |
| **Wrong password error (`bad_password`)** | Double-check your username and password. The extension stops immediately without sending duplicate legacy login attempts. |
| **Checkpoint / manual verification required** | Complete the verification challenge inside the official Instagram mobile app or browser first, then try **Connect** again. |
| **Login request denied on phone** | Tap **Connect** again to start a fresh request—denied approvals cannot be resumed. |
| **Verification code rejected or expired** | Check for typos or wait for a fresh code; if the verification session expired, restart **Connect**. |
| **Requests stopped with `HTTP 429` (rate limit)** | Instagram temporarily throttled requests. Wait about `60` seconds for the cooldown to expire before retrying. |
| **A pasted token is rejected (`:10:`)** | Web browser sessions (client type `:10:`) are rejected by `i.instagram.com`. Use an Android session instead. |
| **Very old comments don't show images** | Automatic pagination is capped at `6` pages per post to stay within rate limits. |
| **Setup still shows the login form after updating** | Reload the unpacked extension in `chrome://extensions` (or replace it with the newly extracted release folder) and reopen Setup. |

---

## Disclaimer

This project is **unofficial** and is not affiliated with, endorsed by, or connected to Instagram or Meta Platforms, Inc. It is provided for personal and educational use; users are solely responsible for complying with Instagram's Terms of Service.

---

<div align="center">

Released under the [**MIT License**](./LICENSE)

Contributions, issues, and pull requests are welcome at [**DEVTE544/InstaWebMedia**](https://github.com/DEVTE544/InstaWebMedia).

</div>
