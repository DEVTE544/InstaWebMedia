# InstaWebMedia
### Restore Comment Photos & Media on Instagram Web

[العربية](https://github.com/DEVTE544/InstaWebMedia/blob/main/README_AR.md) | **English**

**InstaWebMedia** is an open-source browser UserScript that restores and renders **attached photos, GIFs, and stickers inside Instagram Web comments** (`www.instagram.com`), replacing the default *"Photo available on the app"* placeholder text.

---

## Features

- **Automatic Comment Media Rendering:** Detects comment media placeholders and replaces them with the highest-resolution available image, GIF, or sticker.
- **Built-In Lightbox Viewer:** Click any comment image to zoom in or open the full-resolution media in a new tab.
- **Replies & Pagination Support:** Fetches top-level comments, threaded replies (`child_comments`), and paginates via `next_min_id` (up to 6 pages per post automatically).
- **Cookie-Isolated Requests:** Calls `i.instagram.com` with `anonymous: true` so requests never collide with your desktop browser's web cookies.
- **Local Settings Modal:** Clean built-in UI to save, validate, update, or delete your Android token locally, with automatic session-type validation.
- **Smart Circuit Breaker & Throttling:** Serialized request queue (`350ms` spacing), automatic pause on expired tokens (`HTTP 401/403`), and a 60-second cooldown on rate limits (`HTTP 429`).
- **Multi-Language Placeholder Detection:** Works across 9 Instagram Web UI languages (English, Arabic, Spanish, French, German, Portuguese, Italian, Turkish, and Russian).
- **Automatic Update Detection:** Checks GitHub Releases (`api.github.com`) every 12 hours with SemVer comparison, a non-intrusive toast notification, per-version dismiss tracking, manual check buttons (in the settings modal and UserScript menu), and `@updateURL` / `@downloadURL` support.

---

## How It Works

On desktop browsers, `www.instagram.com` strips photo attachments from comment API responses server-side and returns only a `placeholder_text` field—even if Android headers are spoofed with a web session cookie (`:10:`).

**InstaWebMedia** solves this cleanly in three steps:

1. **DOM & Metadata Detection:** A `MutationObserver` watches for comment media placeholder nodes and extracts `mediaId`, `commentId`, and `parentCommentId` from comment permalinks and React Fiber props.
2. **Android Comments API Fetch:** Using `GM_xmlhttpRequest` with `anonymous: true`, the script queries:
   ```text
   GET https://i.instagram.com/api/v1/media/{mediaId}/comments/?can_support_threading=true&permalink_enabled=true
   ```
   sending minimal Android headers (`X-IG-App-ID: 567067343352427`, `X-IG-Capabilities: 3brTv10i`, Android `User-Agent`) alongside your Android `Authorization: Bearer IGT:2:...` header (Android session type `:5:`).
3. **Extraction & Caching:** Reads candidates from:
   ```text
   comment.media_comment_info.media.image_versions2.candidates
   ```
   picks the highest resolution, stores it in a bounded in-memory cache (`MAX_CACHE_SIZE = 3000`), and renders it inline.

---

## Requirements

- Any modern desktop browser (Chrome, Edge, Firefox, Brave, etc.).
- A UserScript manager extension:
  - [Tampermonkey](https://www.tampermonkey.net/) (recommended)
  - or [Violentmonkey](https://violentmonkey.github.io/)
- An Android Instagram `Authorization: Bearer IGT:2:...` token captured from your own Android device or emulator.

---

## Installation

### Option 1: One-Click Install (Recommended)
1. Install **Tampermonkey** or **Violentmonkey** in your browser.
2. Open the direct raw script link:
   - [Install InstaWebMedia.user.js](https://github.com/DEVTE544/InstaWebMedia/releases/latest/download/InstaWebMedia.user.js)
3. Click **Install** when prompted by your UserScript manager.

### Option 2: Manual Install
1. Open the **Tampermonkey** dashboard and click **Create a new script** (`+`).
2. Replace the default template with the full contents of [InstaWebMedia.user.js](https://github.com/DEVTE544/InstaWebMedia/releases/latest/download/InstaWebMedia.user.js).
3. Press `Ctrl + S` to save.

---

## Obtaining Your Android Token & Setup

> [!IMPORTANT]
> Browser web `sessionid` cookies (client type `:10:`) **do not work** against `i.instagram.com` and will return `HTTP 403 login_required`. You must use an `Authorization: Bearer IGT:2:...` token from the Instagram Android app (client type `:5:`).

### 1. Capture the `Authorization` Header on Android
Using an HTTPS inspection proxy such as **HTTP Toolkit** on a rooted Android device or an Android emulator with SSL pinning bypassed:
1. Connect your Android device/emulator to **HTTP Toolkit**.
2. Open the Instagram Android app and open any post's comment section.
3. In HTTP Toolkit, select any request sent to `https://i.instagram.com/api/v1/...`.
4. Under **Request Headers**, copy the full value of the `authorization` header (example format: `Bearer IGT:2:eyJkc191c2VyX2lkIjoiMTIzNDU2Nzg5MCIsInNlc3Npb25pZCI6IjEyMzQ1Njc4OTAlM0FhYmNkZWZnaGklM0E1JTNBZXhhbXBsZSJ9`).

> [!TIP]
> You do **not** need extra headers such as `x-meta-zca` or `x-ig-www-claim`—only the `authorization` header value is required.

### 2. Configure the Script on Instagram Web
1. Open any post on [instagram.com](https://www.instagram.com/) that contains photo comments.
2. Open the settings modal in either of two ways:
   - Click the inline **«تفعيل الصور»** button next to any placeholder text.
   - Or open the Tampermonkey extension menu → **«إعدادات توكن صور التعليقات»**.
3. Paste your `Bearer IGT:2:...` value into the masked input field and click **Save / حفظ وتفعيل**.
4. Comment photos will load and replace the placeholders automatically without refreshing the page.

---

## Security & Privacy

> [!CAUTION]
> **Never share your `Bearer IGT:2:...` token or commit it to GitHub.** Treat it exactly like a live login session cookie for your Instagram account.

- **Local-Only Storage:** Your token is stored strictly inside your browser's local UserScript storage (`GM_setValue`).
- **No Third-Party Servers:** `@connect` is restricted exclusively to `i.instagram.com`, `www.instagram.com`, and `api.github.com` (the latter is used strictly for anonymous release version checks; your token is never sent to GitHub).
- **Zero Console Logging:** The script never prints your token or `sessionid` to the developer console.
- **One-Click Revocation:** You can remove the saved token anytime via the **Delete Token** button in the settings modal, or invalidate it completely by logging out of the Instagram Android app or changing your password.

---

## Troubleshooting & FAQ

| Issue / Question | Cause & Solution |
| :--- | :--- |
| **A red "Update Token" pill appears** | Your Android token expired or was logged out (`HTTP 401/403`). Capture a fresh Android `Bearer IGT:2:...` token and paste it into the settings modal. |
| **Token is rejected immediately** | Verify the token came from the **Android app** (`:5:` session) rather than Instagram Web (`:10:` session). The settings modal displays the detected session type automatically. |
| **Very old comments don't load images** | Automatic pagination is capped at `6` pages per post (`MAX_PAGES_PER_POST`) to keep browsing fast and avoid excessive requests. You can adjust this value in `CONFIG`. |
| **Images stop loading after `HTTP 429`** | Instagram temporarily rate-limited requests; the script automatically pauses for 60 seconds and resumes on its own. |

---

## Disclaimer

This project is **unofficial** and is not affiliated with, endorsed by, or connected to Instagram or Meta Platforms, Inc. It is provided for personal and educational use; users are solely responsible for complying with Instagram's Terms of Service.

---

## License

Released under the [**MIT License**](https://github.com/DEVTE544/InstaWebMedia/blob/main/LICENSE). Contributions, issues, and pull requests are welcome at [DEVTE544/InstaWebMedia](https://github.com/DEVTE544/InstaWebMedia).
