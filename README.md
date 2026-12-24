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
  <img src="https://img.shields.io/badge/JavaScript-Chromium_Extension-F7DF1E?style=flat-square&logo=javascript&logoColor=000" alt="Chromium Extension" />
  <a href="./LICENSE"><img src="https://img.shields.io/github/license/DEVTE544/InstaWebMedia?style=flat-square&color=2ECC71&label=License" alt="MIT License" /></a>
</p>

<!-- Primary Action Buttons -->
<p>
  <a href="https://github.com/DEVTE544/InstaWebMedia"><img src="https://img.shields.io/badge/%E2%AC%87_Install-Load_unpacked_extension-0095F6?style=for-the-badge" alt="Install InstaWebMedia extension" /></a>
  <a href="https://github.com/DEVTE544/InstaWebMedia/releases"><img src="https://img.shields.io/badge/Releases_%26_Changelog-1F2937?style=for-the-badge&logo=github&logoColor=white" alt="Releases & Changelog" /></a>
  <a href="https://github.com/DEVTE544/InstaWebMedia/issues"><img src="https://img.shields.io/badge/Report_Issue-ED4956?style=for-the-badge&logo=github&logoColor=white" alt="Report Issue" /></a>
</p>

<!-- Quick Navigation -->
<p>
  <a href="#features">Features</a> •
  <a href="#how-it-works">How It Works</a> •
  <a href="#installation">Installation</a> •
  <a href="#obtaining-your-android-token--setup">Token Setup</a> •
  <a href="#security--privacy">Security</a> •
  <a href="#troubleshooting--faq">FAQ</a>
</p>

</div>

---

**InstaWebMedia** is an open-source Chromium extension that restores and renders **attached photos, GIFs, and stickers inside Instagram Web comments** (`www.instagram.com`), replacing the default *"Photo available on the app"* placeholder text.

## At a Glance

| Property | Value |
| :--- | :--- |
| **Endpoint** | `https://i.instagram.com/api/v1/media/{mediaId}/comments/` |
| **Authentication** | One-time Android login on this computer, or advanced Bearer paste |
| **Default UI Language** | English (`EN`) with live toggle to Arabic (`AR`) and full `LTR`/`RTL` support |
| **Update detection** | Checks GitHub Releases every 12 hours and shows a notice when a newer version exists |
| **Dependencies** | Zero remote scripts (Manifest V3, local JS only) |
| **License** | MIT |

---

## Features

- **Automatic Comment Media Rendering:** Detects comment media placeholders and replaces them with the highest-resolution available image, GIF, or sticker.
- **Bilingual Flat UI (English / Arabic):** Defaults to **English (`LTR`)** with an **`EN | AR`** switcher on the Setup page. The popup, Setup page, and in-page controls follow the saved language and switch between `LTR` and `RTL`.
- **Built-In Lightbox Viewer:** Click any comment image to zoom in or open the full-resolution media in a new tab.
- **Replies & Pagination Support:** Fetches top-level comments, threaded replies (`child_comments`), and paginates via `next_min_id` (up to 6 pages per post automatically).
- **Cookie-Isolated Requests:** Calls `i.instagram.com` with `anonymous: true` so requests never collide with your desktop browser's web cookies.
- **Connected Account Panel:** After login, Setup and the popup show the saved account name, with Pause, Resume, Disconnect, and Use another account.
- **Smart Circuit Breaker & Throttling:** Serialized request queue (`350ms` spacing), automatic pause on expired tokens (`HTTP 401/403`), and a 60-second cooldown on rate limits (`HTTP 429`).
- **Multi-Language Placeholder Detection:** Works across 9 Instagram Web UI languages (English, Arabic, Spanish, French, German, Portuguese, Italian, Turkish, and Russian).
- **Automatic Update Detection:** Checks GitHub Releases (`api.github.com`) every 12 hours with SemVer comparison. If a newer version exists, Setup, the popup, and Instagram show a notice with Open release and Dismiss. Setup also has a manual Check for updates button. Unpacked installs still need a manual reload after downloading the new build.

---

## How It Works

On desktop browsers, `www.instagram.com` strips photo attachments from comment API responses server-side and returns only a `placeholder_text` field—even if Android headers are spoofed with a web session cookie (`:10:`).

**InstaWebMedia** solves this cleanly in three steps:

1. **DOM & Metadata Detection:** A `MutationObserver` watches for comment media placeholder nodes and extracts `mediaId`, `commentId`, and `parentCommentId` from comment permalinks and React Fiber props.
2. **Android Comments API Fetch:** Using `GM_xmlhttpRequest` with `anonymous: true`, the script queries:
   ```text
   GET https://i.instagram.com/api/v1/media/{mediaId}/comments/?can_support_threading=true&permalink_enabled=true
   ```
   sending minimal Android headers (`X-IG-App-ID: 567067343352427`, `X-IG-Capabilities: 3brTv10i`, Android `User-Agent`) alongside an Android `Authorization: Bearer IGT:2:...` header. Web `:10:` cookies are rejected.
3. **Extraction & Caching:** Reads candidates from:
   ```text
   comment.media_comment_info.media.image_versions2.candidates
   ```
   picks the highest resolution, stores it in a bounded in-memory cache (`MAX_CACHE_SIZE = 3000`), and renders it inline.

---

## Requirements

- A Chromium desktop browser: Chrome, Brave, or Edge.
- An Instagram account. A secondary account is recommended for public posts.

---

## Installation

1. Download or clone this repository.
2. Open `chrome://extensions`, `brave://extensions`, or `edge://extensions`.
3. Enable **Developer mode**.
4. Click **Load unpacked** and select the `extension` folder.
5. Pin InstaWebMedia if you want the toolbar button.

The previous UserScript remains in `InstaWebMedia.user.js` as a frozen legacy build.

---

## Setup

> [!IMPORTANT]
> Browser web `sessionid` cookies (client type `:10:`) **do not work** against `i.instagram.com`. The extension creates or stores an Android session locally.

1. Open [instagram.com](https://www.instagram.com/) with the account you want to browse.
2. Click **Enable Photos** next to a comment placeholder, or open the extension popup and choose **Setup**.
3. Leave the username field empty until you type it yourself. Prefer a secondary account for loading comment photos.
4. Enter the password once. If Instagram asks for a verification code or phone approval, complete that step on the same page.
5. After a successful login, Setup shows the connected account name. The password is discarded. The Android session stays in local extension storage.
6. Use **Pause** to stop loading comment photos without removing the saved account, then **Resume** to start again.
7. Use **Disconnect** to remove the saved account, or **Use another account** to replace it.

You can browse Instagram with your main account while the saved secondary account loads comment photos.

Advanced users can still paste a `Bearer IGT:2:...` token from an Android session.

---

## Security & Privacy

> [!CAUTION]
> **Never share your `Bearer IGT:2:...` token or commit it to GitHub.** Treat it exactly like a live login session cookie for your Instagram account.

- **Local-Only Storage:** The Android session is stored in `chrome.storage.local`. The password is used only for the login request and is not saved.
- **No Third-Party Servers:** Host access is limited to Instagram and `api.github.com` for anonymous release checks.
- **Zero Console Logging:** The extension never prints your token, password, or `sessionid` to the developer console.
- **Pause without logout:** Use **Pause** to stop comment photos while keeping the saved account. Use **Disconnect** on the setup page or popup, or change your Instagram password, to remove the session.

---

## Troubleshooting & FAQ

| Issue / Question | Cause & Solution |
| :--- | :--- |
| **Enable Photos appears next to a placeholder** | The extension has no Android session yet. Open Setup and connect once. |
| **Login asks for a verification code** | Enter the Instagram code on the setup page, or approve the login from the official app if Instagram requests that. |
| **Setup still shows the login form after connecting** | Reload the unpacked extension, then open Setup again. A connected session should show the account name. |
| **A pasted token is rejected** | Use an Android Bearer session, not a web `:10:` cookie. |
| **Very old comments don't load images** | Automatic pagination is capped at 6 pages per post. |
| **Images stop loading after `HTTP 429`** | Instagram temporarily rate-limited requests; the extension pauses for 60 seconds and then resumes. |

---

## Disclaimer

This project is **unofficial** and is not affiliated with, endorsed by, or connected to Instagram or Meta Platforms, Inc. It is provided for personal and educational use; users are solely responsible for complying with Instagram's Terms of Service.

---

<div align="center">

Released under the [**MIT License**](./LICENSE)

Contributions, issues, and pull requests are welcome at [**DEVTE544/InstaWebMedia**](https://github.com/DEVTE544/InstaWebMedia).

</div>
