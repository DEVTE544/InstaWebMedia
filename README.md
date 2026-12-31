<div align="center">

# InstaWebMedia

### View & Post Photos, GIFs & Stickers in Instagram Web Comments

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

**InstaWebMedia** is an open-source Chromium **Manifest V3** extension that restores **attached photos, GIFs, and stickers inside Instagram Web comments** (`www.instagram.com`)—replacing *"Photo available on the app"* / *"الصورة متوفرة على التطبيق"* placeholders—and lets you **post photo, GIF, and reply comments** directly from the desktop browser with multi-account separation, a unified lightbox, and a local Saved Media library.

## At a Glance

| Property | Value |
| :--- | :--- |
| **Architecture** | Chromium Manifest V3 (Background Service Worker + Declarative Net Request + IndexedDB) |
| **Comments Endpoints** | `i.instagram.com/api/v1/media/{mediaId}/comments/`, `child_comments/`, `inline_child_comments/`, `stream_comments/` |
| **Posting Endpoints** | `rupload_igphoto/`, `media/configure_to_comment/`, `media/{id}/comment/`, `creatives/story_media_search_keyed_format/`, `media/{mediaId}/info/` |
| **Multi-Account & Roles** | Up to `10` Android accounts with independent **Comment Media Viewer** & **Comment Media Poster** assignment (auto-migrates `v4.2.0` single sessions) |
| **Authentication & 2FA** | Android CAA login (or `Bearer IGT:2:...` paste) with phone approval polling, Authenticator (`TOTP`), `WhatsApp`, `SMS`, and Backup codes |
| **Saved Media Library** | Local IndexedDB (`iwm_favorites_v1`) for up to `100` favorite images (`Blob`, up to `4 MB` each) and `100` GIFs, isolated from cache clearing |
| **Dashboard & UI** | Responsive 6-tab flat glassmorphism dashboard (`Accounts`, `Features`, `API Profiles`, `Saved`, `Settings`, `About`), official transparent icons (`16`/`32`/`48`/`128`), top-center toasts, zero native dialogs |
| **UI Languages & Themes** | English (`EN`, default, `LTR`) & Arabic (`AR`, `RTL`), Dark / Light / Auto themes, plus per-site IG theme sync |
| **Dependencies** | Zero remote scripts, zero `eval`, zero WASM (local vanilla JS + bundled RSA PKCS#1 v1.5) |
| **License** | MIT |

---

## Features

- **Automatic Comment Media Rendering & Deep Replies:** Detects English and Arabic media placeholders across posts, modals, and Reels, recursively harvests `child_comments`, paginates `inline_child_comments/` (up to `3` reply pages) and post comments (`6` pages max), and renders the highest-resolution image, GIF, or sticker.
- **In-Page Photo, GIF & Reply Comment Posting:** Injects language-independent `GIF` and `Photo` buttons into feed, modal, and Reels comment composers with proactive post-capability detection, an active-account badge (`Posting as @...`) plus web-tab mismatch notice, live comment insertion, and working instant `Reply` buttons across classic and modern layouts.
- **Full-Composer Blurred Loading Overlay:** While a Photo or GIF comment is uploading or posting, the entire active composer is covered by a theme-aware blurred loading overlay (`backdrop-filter: blur(5px)`) with a React-safe interaction lock (`aria-busy="true"`, blocking duplicate inputs/clicks while passing `Escape` through to Reels drawers) and guaranteed cleanup.
- **Unified Lightbox & Persistent Favorites (`iwm_favorites_v1`):** Click any comment photo or GIF (restored or native) to open the unified lightbox with **Add to Favorites (`★`)**, **Download**, **Copy image**, and **Copy link**. Saved images are stored offline as Blobs in IndexedDB (`iwm_favorites_v1`) so expired CDN links never break your library, and clearing cache never deletes Saved Media.
- **Saved GIFs & Photo Library Composers:** The **GIF** picker offers **Trending & Search** (cached in `chrome.storage.session` for `12` minutes / `25` entries with lazy loading) and **Favorites** tabs using verified `giphy_media_id` values. The **Photo** composer opens directly into your **Saved Images** library alongside **Upload from device** and local Canvas JPEG conversion/resizing.
- **Multi-Account Separation & Per-Feature Controls:** Connect up to `10` Android accounts with isolated device IDs, queues, and cooldowns—for example, assign a secondary account to **Comment Media Viewer** and another account to **Comment Media Poster**—with account profile pictures (`24px` in Setup and Popup), global **Pause all / Resume all**, and seamless automatic migration from `v4.2.0`.
- **Responsive 6-Tab Glassmorphism Dashboard & Official Icons:** Includes **Accounts**, **Features**, **API Profiles**, **Saved**, **Settings**, and **About**, responsive across desktop and narrow viewports in both `LTR` and `RTL`, featuring top-center glassmorphic toasts, glassmorphic `IGCMConfirm` confirmation dialogs (**0** native `alert`/`confirm`/`prompt`), and official transparent icons (`16`, `32`, `48`, `128`).
- **API Profiles, Smart Import & Sanitized Diagnostics:** Customize User-Agent (`10` synced fields + device presets), headers, and per-profile request delay; import Raw HTTP headers, `cURL`, or `instagrapi` `settings.json` (automatically stripping Bearer tokens and cookies); export Safe Templates or Safe Settings Backups via `showSaveFilePicker`; isolate concurrent profile requests via a `withUserAgent` DNR mutex; and inspect a 60-entry sanitized diagnostic log with redacted IDs.
- **Smart Auth, 2FA & Error Handling:** Supports phone-app approval polling (`7.5s`–`15s` backoff with `25s` delayed hint), **Authenticator (`TOTP`)**, **WhatsApp**, **SMS**, and **8-digit backup codes**, structured Bloks action error classification, and masked `HTTP 404 "Not Found"` challenge detection in `api.js`.
- **Session-Bounded Caching & Update Checks:** Per-account serialized request queues (`350ms` default spacing, `600ms`/`900ms` presets), `15s` timeout (`30s` uploads), `60s` cooldown on `HTTP 429`, bounded session caches (`3000` comments, `500` post capabilities), and 12-hour SemVer update checks against `api.github.com`.

---

## How It Works

On desktop browsers, `www.instagram.com` strips photo attachments from comment responses server-side and returns only a `placeholder_text` field—even if Android headers are spoofed with a web session cookie (`:10:`).

**InstaWebMedia** operates strictly inside **Manifest V3** in three stages:

1. **DOM Detection & Composer Injection:** `extension/content/instagram.js` observes comment placeholders (`MutationObserver`) and detects active comment composers by structure (feed forms, modals, and Reels drawers), communicating exclusively via an 18-message allowlist.
2. **Cookie-Isolated Android API Requests:** The background service worker applies dynamic `declarativeNetRequest` (`modifyHeaders`) rules scoped to extension `xmlhttprequest` calls targeting `i.instagram.com` and `b.i.instagram.com`—protected by a `withUserAgent` mutex per active API Profile—while sending `fetch(..., { credentials: "omit" })` and `Authorization: Bearer IGT:2:...`. Web `:10:` sessions are always rejected.
   ```text
   GET  https://i.instagram.com/api/v1/media/{mediaId}/comments/?can_support_threading=true&permalink_enabled=true
   POST https://i.instagram.com/rupload_igphoto/{entityName}  ->  POST /api/v1/media/configure_to_comment/
   POST https://i.instagram.com/api/v1/media/{targetId}/comment/  (GIF via giphy_media_id)
   ```
3. **Media Extraction, Posting & Local Storage:** Extracts highest-resolution comment candidates (excluding profile avatars), normalizes uploaded photos locally to JPEG via Canvas (max `20 MB` raw input / `8 MB` JPEG / `2048px` upload limit), caches transient media in `chrome.storage.session`, and stores user-favorited images and GIFs locally in `iwm_favorites_v1` IndexedDB.

---

## Requirements

- A Chromium desktop browser: Chrome, Brave, or Edge.
- One or more Instagram accounts (a secondary account is recommended for **Comment Media Viewer** on public posts).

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
> The previous Tampermonkey/Violentmonkey UserScript (`InstaWebMedia.user.js`) remains in the repository strictly as a frozen legacy archive (`v3.3.0`) and is no longer actively updated.

---

## Setup

> [!IMPORTANT]
> Browser web `sessionid` cookies (client type `:10:`) **do not work** against `i.instagram.com`. The extension creates or stores Android sessions locally on your device.

1. Open [instagram.com](https://www.instagram.com/) and click **Enable Photos** next to a comment placeholder, or click the **InstaWebMedia** toolbar icon → **Manage accounts & settings** to open the 6-tab dashboard.
2. In **Accounts**, click **`+`** (**Add account**) to connect an account via username/password or paste an Android `Bearer IGT:2:...` token, and optionally bind a matching **API Profile**. Leave the username field empty until you type it yourself.
3. Passwords are encrypted locally once using bundled RSA PKCS#1 v1.5 + AES-256-GCM and discarded immediately. If Instagram asks for 2FA, approve from **Notifications** in the Instagram mobile app or click **Try another way** to use **Authenticator app**, **WhatsApp**, **SMS**, or an **8-digit backup code**.
4. Open **Features** to toggle **Comment Media Viewer** and **Comment Media Poster** independently and assign the desired account to each role (you can keep using your main account in the browser tab while a secondary account handles **Viewer**).
5. Use **API Profiles**, **Saved**, **Settings** (Language `EN`/`AR`, Theme `Auto`/`Dark`/`Light`, Animations, Request Pacing, Local Cache, and Safe Settings Backup), and **About** (Special Thanks & Updates) as needed.
6. Clicking **Disconnect** removes the selected account locally and calls Instagram's logout endpoint (`POST /api/v1/accounts/logout/`) to revoke the session on Instagram's servers.

> [!WARNING]
> **Posting notice:** **Comment Media Poster** always posts under the account assigned to **Poster** in **Features**. If your open Instagram Web tab is logged into a different account, the composer displays a mismatch reminder before posting.

---

## Security & Privacy

> [!CAUTION]
> **Never share your `Bearer IGT:2:...` token or commit it to GitHub.** Treat it exactly like a live login session cookie for your Instagram account.

- **Trusted-Context Storage & IndexedDB Isolation:** Durable sessions (`iwm_session_v4`), settings (`iwm_settings_v4`), and API profiles (`iwm_api_profiles_v1`) live in `chrome.storage.local` locked via `chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })`, keeping tokens inaccessible to content scripts and web pages. Ephemeral caches (`iwm_runtime_v4`, `iwm_gif_cache_v1`) live in `chrome.storage.session`, and favorite media (`iwm_favorites_v1`) stays in extension-origin IndexedDB.
- **Strict Content Script Message Allowlist:** The background service worker validates `sender.id === chrome.runtime.id` and `^https://(?:www\.)?instagram\.com/` on all `18` allowlisted `CONTENT_MESSAGES`, blocking arbitrary external origins and non-allowlisted extension actions (`LOGIN`, `SAVE_BEARER`, `TWO_STEP_*`, `EXPORT_SAFE_SETTINGS`, etc.).
- **Strict Content Security Policy (CSP):** Extension pages enforce:
  `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' https://*.cdninstagram.com https://*.fbcdn.net https://*.fbsbx.com https://*.giphy.com; connect-src https://i.instagram.com https://b.i.instagram.com https://api.github.com https://*.cdninstagram.com https://*.fbcdn.net https://*.fbsbx.com https://*.giphy.com; form-action 'none'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'`
  with **zero** remote scripts, **zero** `eval`, **zero** WASM, **zero** `innerHTML`, **zero** inline styles, and **zero** native browser `alert`/`confirm`/`prompt` dialogs.
- **CDN Hostname Allowlist & Redirect Re-Verification:** Media fetches validate strict `https:` CDN hostnames (`cdninstagram.com`, `fbcdn.net`, `fbsbx.com`, `giphy.com`), exclude avatar paths, re-verify `res.url` after any HTTP redirect, enforce byte limits (`4 MB` saved images, `8 MB` JPEG uploads, `10 MB` downloads), validate GitHub release links (`https://github.com/DEVTE544/InstaWebMedia/...`), and clean up `ObjectURL`s and fetch timers in `finally`.
- **Least-Privilege Permissions:** Requests only `storage` and `declarativeNetRequestWithHostAccess` (**no `cookies` permission**), with `host_permissions` strictly locked to the 4 approved hosts: `www.instagram.com`, `i.instagram.com`, `b.i.instagram.com`, and `api.github.com`.
- **Zero Sensitive Logging & Sanitized Exports:** Passwords are never stored or logged; Smart Import and Safe Backups strip Bearer tokens, cookies, and device secrets; and Quick Diagnostics automatically redacts numeric/composite media IDs.

---

## Troubleshooting & FAQ

| Issue / Question | Cause & Solution |
| :--- | :--- |
| **Photo or GIF button is disabled on a post** | The post owner disabled comments or GIF comments, or Instagram marked commenting disabled for the assigned Poster account. |
| **Warning says Web tab and Poster account differ** | You are browsing Instagram Web on one account while **Comment Media Poster** is assigned to another account under **Features**. Reassign **Poster** if you want to comment from your active account. |
| **Cannot favorite or re-post an older GIF comment** | Instagram occasionally omits the `giphy_media_id` field on older GIF attachments, preventing safe re-posting via `gif_params`. |
| **No phone approval notification arrives** | Open the Instagram mobile app → **Notifications**, or wait ~25s for the delayed hint and click **Try another way** to switch to **WhatsApp**, **Authenticator app**, **SMS**, or a **backup code**. |
| **Wrong password or checkpoint error** | Double-check credentials (`bad_password`) or complete the checkpoint inside the official Instagram app/browser first, then reconnect. |
| **Requests stopped (`HTTP 429` or `401`/`404 Not Found`)** | `HTTP 429` triggers a `60s` cooldown; `HTTP 401` or a masked `HTTP 404 "Not Found"` marks the session expired until you click **Reconnect** in **Accounts**. |
| **A pasted token is rejected (`:10:`)** | Web browser sessions (client type `:10:`) are rejected by `i.instagram.com`. Use an Android session instead. |
| **Very old comments don't show images** | Automatic pagination is capped at `6` post pages and `3` `inline_child_comments` reply pages per post to stay within rate limits. |
| **Extension still shows old UI after updating** | Reload the unpacked extension in `chrome://extensions` (or replace it with the newly extracted `v5.0.0` folder) and refresh open Instagram tabs. |

---

## Disclaimer

This project is **unofficial** and is not affiliated with, endorsed by, or connected to Instagram or Meta Platforms, Inc. It is provided for personal and educational use; users are solely responsible for complying with Instagram's Terms of Service.

---

<div align="center">

Released under the [**MIT License**](./LICENSE)

Contributions, issues, and pull requests are welcome at [**DEVTE544/InstaWebMedia**](https://github.com/DEVTE544/InstaWebMedia).

</div>
