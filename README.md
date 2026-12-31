<div align="center">

<img src="./extension/icons/icon128.png" width="96" height="96" alt="InstaWebMedia Logo" />

# InstaWebMedia

### View, Post & Save Photos and GIFs in Instagram Web Comments

<!-- Language Switcher -->
<p>
  <a href="./README.md"><img src="https://img.shields.io/badge/Language-English-0095F6?style=for-the-badge" alt="English" /></a>
  <a href="./README_AR.md"><img src="./assets/badges/lang-ar-inactive.svg" alt="العربية" /></a>
</p>

<!-- Project Badges -->
<p>
  <a href="https://github.com/DEVTE544/InstaWebMedia/releases/latest"><img src="https://img.shields.io/github/v/release/DEVTE544/InstaWebMedia?style=flat-square&color=0095F6&label=Release" alt="Latest Release" /></a>
  <img src="https://img.shields.io/badge/Chrome_%7C_Brave_%7C_Edge-Manifest_V3-F7DF1E?style=flat-square&logo=googlechrome&logoColor=000" alt="Chromium Manifest V3 Extension" />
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
  <a href="#installation">Installation</a> •
  <a href="#quick-start">Quick Start</a> •
  <a href="#privacy--security">Privacy & Security</a> •
  <a href="#faq">FAQ</a>
</p>

</div>

---

On desktop browsers, Instagram replaces comment photos with *"Photo available on the app"* and hides photo/GIF posting controls. **InstaWebMedia** brings the full comment media experience to **Instagram Web** (`www.instagram.com`)—letting you **view**, **post**, and **save** photos, GIFs, stickers, and replies right from your browser.

---

## Features

### View Comment Media Effortlessly
- **Automatic Restoration:** Instantly replaces *"Photo available on the app"* placeholders with crisp, high-resolution photos, GIFs, and stickers across feed posts, pop-up modals, and Reels.
- **Nested Replies Support:** Automatically loads media hidden inside threaded comment replies so you never miss a reaction.

### Post Photos, GIFs & Replies from Desktop
- **Built-In Composer Controls:** Adds clean **Photo** and **GIF** buttons directly inside Instagram's comment bar across posts, modals, and Reels.
- **GIF Trending & Search:** Browse trending GIFs, search in real time, or pick from your saved favorites.
- **Smart Upload & Smooth Loading:** Upload photos directly from your device or your Saved library, with a full-composer blurred loading overlay that prevents accidental double-posting until your comment is live.
- **Instant Live Insertion:** Newly posted media comments appear right away with working **Reply** buttons.

### Unified Lightbox & Offline Saved Library
- **Click to Preview:** Open any comment photo or GIF in a clean lightbox to **Download**, **Copy image**, **Copy link**, or **Favorite (`★`)**.
- **Always-Available Saved Media:** Favorite photos are stored offline right inside your browser so expired Instagram links never break your collection—and clearing temporary cache never touches your saved library.

### Multi-Account Separation
- **Up to 10 Accounts:** Connect multiple accounts and independently assign which account **Views** comment media and which account **Posts** comments.
- **Safety Reminders:** See which account you're posting as (`Posting as @...`) with an automatic heads-up if your open Instagram tab is signed into a different account.
- **One-Click Pause:** Pause or resume the extension globally at any time from the toolbar popup or dashboard.

### Modern, Responsive Dashboard
- **Bilingual & Theme-Aware:** Full **English (`LTR`)** and **Arabic (`RTL`)** support, **Dark / Light / Auto** themes, an **Animations** toggle, and a responsive glassmorphism layout that adapts cleanly to narrow windows.
- **Power-User Tools:** Built-in **API Profiles** customization, smart settings import, safe settings backup/export, and quick sanitized diagnostics.

---

## Installation

Works on **Google Chrome**, **Brave**, **Microsoft Edge**, and other Chromium desktop browsers.

1. Download **`InstaWebMedia-extension.zip`** from [**Releases (Latest)**](https://github.com/DEVTE544/InstaWebMedia/releases/latest).
2. Extract the zip file to a permanent folder on your computer.
3. Open `chrome://extensions` (or `brave://extensions` / `edge://extensions`).
4. Turn on **Developer mode** in the top-right corner.
5. Click **Load unpacked** and select the extracted folder.
6. Pin **InstaWebMedia** to your browser toolbar for quick access.

<details>
<summary><strong>Install from Source (Developers)</strong></summary>

1. Clone this repository:
   ```bash
   git clone https://github.com/DEVTE544/InstaWebMedia.git
   ```
2. Open your browser's Extensions page and enable **Developer mode**.
3. Click **Load unpacked** and select the `extension/` folder inside the repository.

> *Note: The older Tampermonkey UserScript (`InstaWebMedia.user.js`, v3.3.0) remains in the repository as a frozen legacy archive and is no longer updated.*

</details>

---

## Quick Start

1. **Open the Dashboard:** Click the **InstaWebMedia** icon in your toolbar → **Manage accounts & settings** (or click **Enable Photos** next to any comment placeholder on Instagram).
2. **Connect an Account:** In **Accounts**, click **`+`** to sign in with your Instagram username & password (or paste an existing Android session token).
   - If two-factor authentication (2FA) is enabled, approve the login from **Notifications** in the Instagram mobile app, or click **Try another way** to use an **Authenticator app**, **WhatsApp**, **SMS**, or an **8-digit backup code**.
3. **Choose Your Roles:** Open **Features** to turn **Comment Media Viewer** and **Comment Media Poster** on or off, and pick which account handles each role. *(Tip: Many users assign a secondary account to **Viewer** while keeping their main account for browsing or posting.)*
4. **Enjoy Instagram Web:** Refresh your Instagram tab—comment photos and GIFs will load automatically, and **Photo** / **GIF** buttons will appear in comment boxes.
5. **Disconnect Anytime:** Clicking **Disconnect** in **Accounts** removes the account locally and logs the session out on Instagram's servers.

---

## Privacy & Security

- **100% Local on Your Device:** Your sessions, settings, and saved media stay strictly in your browser—there are no external servers, analytics, or tracking.
- **Passwords Are Never Stored:** Your password is encrypted once locally during login and discarded immediately.
- **Minimal Permissions:** Requests only the minimum browser access needed to work on Instagram and check GitHub for updates (no access to your browser cookies or other websites).
- **Open Source:** Fully auditable vanilla JavaScript with zero remote scripts.

> [!CAUTION]
> **Never share your login token (`Bearer IGT:2:...`) with anyone or post it online.** Treat it just like your Instagram password.

<details>
<summary><strong>Technical Architecture & Security Details (For Developers)</strong></summary>

- **Manifest V3 & Cookie Isolation:** Uses a Background Service Worker + `declarativeNetRequestWithHostAccess` (no `cookies` permission) with `credentials: "omit"` to send isolated Android API requests (`i.instagram.com` / `b.i.instagram.com`) without touching your web browser session.
- **Locked Host Permissions:** Strictly limited to `www.instagram.com`, `i.instagram.com`, `b.i.instagram.com`, and `api.github.com`.
- **Trusted-Context Storage:** Sessions and settings are stored in `chrome.storage.local` with `TRUSTED_CONTEXTS` access level (inaccessible to content scripts and web pages). Temporary caches live in `chrome.storage.session`, and offline favorite media lives in extension-origin IndexedDB.
- **Strict Content Security Policy (CSP):** Zero remote scripts, zero `eval`, zero WASM, zero `innerHTML`, zero inline styles, and zero native browser `alert`/`confirm`/`prompt` dialogs.
- **Input & Network Hardening:** Enforces strict `https:` CDN hostname allowlists (`cdninstagram.com`, `fbcdn.net`, `fbsbx.com`, `giphy.com`) with post-redirect re-verification, `sender.id` + `instagram.com` origin validation on all content-script messages, validated GitHub release URLs, and sanitized diagnostics/exports that strip tokens and cookies.

</details>

---

## FAQ

| Question / Issue | Quick Answer |
| :--- | :--- |
| **Why are the Photo or GIF buttons disabled on a post?** | The post author turned off comments or media comments for that post, or Instagram restricted commenting for the selected account. |
| **I see a warning that my browser tab and Poster account don't match.** | You're browsing Instagram on one account while **Comment Media Poster** is assigned to another account. Open **Features** to switch the assigned Poster account if needed. |
| **I didn't receive the 2FA login notification on my phone.** | Open the Instagram mobile app → **Notifications**, or wait ~25 seconds and click **Try another way** to use **WhatsApp**, **Authenticator app**, **SMS**, or a **backup code**. |
| **Photos stopped loading or I see a session expired notice.** | Instagram occasionally expires sessions or asks for a security check. Open **Accounts** and click **Reconnect** (or complete any security prompt in the official Instagram app first). |
| **Why can't I favorite or re-post a specific older GIF?** | Instagram omits the GIF identifier on some older GIF comments, so they can be viewed but not saved or re-posted. |
| **I updated the extension, but still see the old version.** | Open `chrome://extensions`, click the **Reload** icon on **InstaWebMedia** (or replace the folder with the newly extracted zip), and refresh your Instagram tabs. |

---

## Special Thanks

Special thanks to [**instagrapi**](https://github.com/subzeroid/instagrapi) and [**Daniel Jackson (`@danieljcksn`)**](https://github.com/danieljcksn) for their contributions and inspiration.

## Disclaimer

This project is **unofficial** and is not affiliated with, endorsed by, or connected to Instagram or Meta Platforms, Inc. It is provided for personal and educational use; users are responsible for complying with Instagram's Terms of Service.

---

<div align="center">

Released under the [**MIT License**](./LICENSE)

Contributions, issues, and pull requests are welcome at [**DEVTE544/InstaWebMedia**](https://github.com/DEVTE544/InstaWebMedia).

</div>
