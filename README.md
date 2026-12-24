<div align="center">

**English** · [Español](README.es.md)

<img src="assets/brand/icon_128.png" width="88" alt="MediaDownloader">

# MediaDownloader

Save Instagram carousels, Facebook videos and images from web pages in one side panel.

![Manifest V3](https://img.shields.io/badge/Manifest-V3-4F46E5?style=flat-square)
![Version 1.0.1](https://img.shields.io/badge/Version-1.0.1-2563EB?style=flat-square)
![Chrome · Brave · Edge](https://img.shields.io/badge/Chrome%20%C2%B7%20Brave%20%C2%B7%20Edge-334155?style=flat-square)
[![MIT License](https://img.shields.io/badge/License-MIT-0F766E?style=flat-square)](LICENSE)
[![100% Local · No Telemetry](https://img.shields.io/badge/100%25%20Local%20%C2%B7%20No%20Telemetry-16724B?style=flat-square)](docs/PRIVACY.html)

<img src="docs/screenshots/hero-panel.png" width="420" alt="MediaDownloader side panel with five of six carousel photos selected and controls to download them or save a ZIP">

[**Download v1.0.1**](https://github.com/Hydza/MediaDownloader/releases/download/v1.0.1/MediaDownloader-v1.0.1.zip) · [Installation](#installation) · [Quick start](#quick-start)

</div>

**Contents** · [Features](#features) · [Screenshots](#screenshots) · [Installation](#installation) · [Quick start](#quick-start) · [Shortcuts](#shortcuts) · [Permissions and privacy](#permissions-and-privacy) · [Project files](#project-files) · [License](#license)

## Features

### Instagram

- Browse posts, Reels, stories and highlights. Select individual slides or save the selection as a ZIP. When **On page** appears, advance through the carousel to load more slides.
- Choose inline or floating controls, customize filenames and select **Highest (DASH)** or **Compatible (H.264)**. You can enable an H.264 fallback if DASH fails.
- Open an attachment in Messages to save an available photo, video or voice note. When **Save playback** appears, keep the viewer open to create a WebM from the active player in real time. It uses neither the screen nor the microphone.
- Each tab can reuse metadata for up to eight complete collections of at most 20 items each. Posts expire after 30 seconds, stories and highlights after 10 seconds. Partial carousels and message attachments stay out of this cache.

### Facebook

- Detection starts when you choose **Agree and enable detection**. Use **Now** for the active media, **Library** to filter and select items, and **Saved** to review completed downloads for the tab.
- Choose an available quality. The extension can combine compatible video and audio tracks into an MP4 locally. **Direct download** skips this step and may produce silent video.
- The library defaults to 500 records per tab and a 24-hour expiry. All tabs share a 5 MiB budget for UTF-8 serialized metadata, adjustable from 1 to 8 MiB. You can group captures by page instead of by tab.
- Clearing the library keeps **Saved**. Closing a tab removes both lists for that tab. Downloaded files stay on disk.

### Gallery

- Open **Images** to scan the page, image links, backgrounds and loaded resources. **Live** adds images as you scroll and pauses when the gallery is hidden. Enable **Capture canvas** and run a manual scan for canvas images.
- Filter by dimensions, orientation or URL using text, wildcards or regular expressions. Review excluded images, hide duplicates and set a subfolder or filename pattern under **Options**.
- Save files separately or as a ZIP. The gallery warns at 576 MiB. Each local ZIP is limited to **640 MiB**, including filenames and headers. Split large selections and keep the window open until preparation finishes.

### Side Panel & Diagnostics

The toolbar icon opens the panel for the active tab. Detach it into a floating window that follows the original browser window. The panel uses the browser language. On-page controls follow English or Spanish pages when available.

Right-click the extension icon and open **Options**. Choose **Start logging**, reproduce the issue, then **Stop and download JSON**. The log holds up to 1,024 recent events and counts replaced events in `dropped`. Facebook events and counters have a separate export.

## Screenshots

The extension is running in English with synthetic sample media. Click any screenshot to enlarge it.

<table>
  <tr>
    <td width="50%" align="center"><img src="docs/screenshots/hero-panel.png" alt="Side panel with the Images, Facebook and Instagram tabs"><br><strong>Side panel</strong> · Pick carousel slides</td>
    <td width="50%" align="center"><img src="docs/screenshots/instagram-panel.png" alt="Instagram on-page viewer showing the first of six photos and the Download button"><br><strong>Instagram</strong> · Preview the active slide</td>
  </tr>
  <tr>
    <td align="center"><img src="docs/screenshots/facebook-library.png" alt="Four selected Facebook videos with durations and 720p and 1080p quality labels"><br><strong>Facebook</strong> · Save multiple videos</td>
    <td align="center"><img src="docs/screenshots/gallery-filters.png" alt="Gallery with size and orientation filters, eight selected thumbnails and ZIP enabled"><br><strong>Gallery</strong> · Filter and save a ZIP</td>
  </tr>
</table>

## Installation

Use desktop Chrome, Brave or Edge based on Chromium 121 or later. All runtime dependencies are included.

### From GitHub Releases

1. Open [Release v1.0.1](https://github.com/Hydza/MediaDownloader/releases/tag/v1.0.1) and download **MediaDownloader-v1.0.1.zip** under **Assets**.
2. Extract the ZIP into a permanent folder. Keep the folder in place while the extension is installed.
3. Open `chrome://extensions`, `brave://extensions` or `edge://extensions` in the address bar.
4. Enable **Developer mode**, click **Load unpacked** and select the folder containing `manifest.json`.
5. Pin MediaDownloader to the toolbar and refresh any Instagram or Facebook tabs that were already open.

### From source

```sh
git clone https://github.com/Hydza/MediaDownloader.git
```

Follow steps 3–5 above and select the cloned `MediaDownloader` folder. No package installation or build is required.

## Quick start

1. Open a page containing media you have permission to save and click the extension icon.
2. On **Instagram**, open a post and click **Detect media**. On **Facebook**, enable detection, play a video and open **Library**. On other pages, choose **Images**.
3. Select your items and use the download button. For an expired link, reopen the media and scan again. Availability depends on the site and your current session.

## Shortcuts

| Where | Keys | Action |
| --- | --- | --- |
| Active Facebook tab | `Alt+Shift+D` | Download the playing media. Check the browser’s extension shortcuts if this command is unassigned. |
| Facebook library | Arrow keys · `S` · `D` · `Q` | Move focus, toggle a card, download the focused card or save selected items. These defaults are configurable. |
| Instagram page | `Shift+D` · `Shift+S` · `Shift+A` · `Esc` | Activate the download button, toggle selection mode in the open viewer, select or clear everything while selecting, or close the viewer. |
| Gallery | `Shift+click` · `Space` · `Enter` | Select a range, toggle the focused image or enlarge it. |
| Gallery | `Ctrl+A` · `Esc` · `Ctrl+Enter` | Select visible images, clear the selection or start the download. |

## Permissions and privacy

Media processing, ZIP creation and diagnostics stay on your device. Previews and downloads contact the original sites and their content delivery networks. Instagram uses your existing site session and stores preferences locally on the site. MediaDownloader runs no analytics service and sends no diagnostic reports automatically.

| Permission or site access | Purpose |
| --- | --- |
| `sidePanel` | Open the browser’s side panel alongside the active page. |
| `activeTab` | Temporarily access the current page after you click the toolbar icon. |
| `scripting` | Run the image scanner and load site-specific controls and media tools on authorized pages. |
| `webRequest` | Detect Facebook media requests, including MP4 and byte-range requests to its CDN. |
| `webNavigation` | Track Facebook page changes and identify the current document when reconnecting Instagram controls. |
| `storage` | Keep preferences, consent and diagnostics locally, plus temporary captures and download records in session storage. |
| `alarms` | Periodically check Facebook records for expiry. |
| `downloads` | Start downloads, monitor their status and locate saved files. |
| `offscreen` | Prepare Facebook media files and Blob URLs in a hidden extension document. |
| `declarativeNetRequestWithHostAccess` | Set the Facebook referrer on matching CDN requests. The `fbcdn_referer` rule starts disabled and is enabled after consent. |
| `https://*.facebook.com/*` | Display Facebook controls and detect media after consent. |
| `https://*.fbcdn.net/*` | Detect Facebook media requests and fetch thumbnails and media files. |
| `https://www.instagram.com/*` | Display Instagram controls and retrieve media information for your session. |
| `https://*.cdninstagram.com/*` | Load Instagram previews and media files. |
| `<all_urls>` (optional) | Let the gallery scan other tabs and read HTTP or HTTPS images for ZIP creation. Browser restrictions still apply. |

Read the [privacy policy and third-party notices](docs/PRIVACY.html) for retention details and local export options.

## Project files

<details>
<summary>Folder guide and third-party libraries</summary>

```text
manifest.json   Manifest V3 configuration and permissions
background.js   Service worker entry point
_locales/       English and Spanish browser strings
assets/         Icons and local Manrope font
panel/          Side panel, floating window and diagnostics
instagram/      On-page controls, media selection and video muxing
facebook/       Detection, library, request rules and offscreen processing
gallery/        Image discovery, filters and download options
shared/         Common controls, diagnostics and ZIP writer
lib/            Bundled third-party libraries
docs/           Privacy policy, notices and screenshots
```

The gallery uses Preact, Hooks, Signals, HTM and noUiSlider. The extension also bundles js-cookie and MP4Box.js. See the [component credits and licenses](docs/PRIVACY.html).

</details>

## License

[MIT License](LICENSE) · Copyright © 2026 Hydza
