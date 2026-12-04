# Nightman: Dark Mode for Docs, Sheets & Web

A Chrome extension that adds dark mode to Google Docs, Sheets and Slides, and to the rest of the web. It also works in Edge and Brave.

**[Install Nightman from the Chrome Web Store](https://chromewebstore.google.com/detail/nightman-dark-mode-for-do/oahdgnlomolohkhaneinmdkdpkfakaca)**. It also installs from there in Edge and Brave.

- **Sites with their own dark theme get it.** Many sites (GitHub, MDN and others) ship a dark theme that only appears when your computer is in dark mode. Nightman switches it on, exactly as the site's designers made it.
- **Other sites get a dark version.** Photos, brand-coloured buttons, colour swatches in shops and dark sections keep their colours.
- **Docs, Sheets and Slides stay readable.** Text and highlight colours keep their hue, and photos in documents aren't inverted.
- **Sites that are already dark are left alone.**

## Install from this repository (developer mode)

Only needed to try changes that aren't in the store version yet. Remove the store version first, so you don't run two copies.

Download this repository (green **Code** button → **Download ZIP**) and unzip it, or clone it. Then:

1. Open `chrome://extensions` (or `edge://extensions`, `brave://extensions`).
2. Turn on **Developer mode** (top-right toggle).
3. **New install:** click **Load unpacked** and select this folder.
   **Already installed:** click the ↻ reload icon on the extension's card.
4. Reload any tabs that were already open.

## Use

Nightman starts on Google Docs and Sheets. For Google Slides, turn on **Google Slides** in its menu. To use it on other websites, turn on **All websites** in its menu (or on the welcome page). Chrome then asks for permission. You can also allow it one site at a time.

Click the Nightman icon:

- **Master switch** (top right): dark mode on or off everywhere.
- **This site**: on or off for the site you're on. **Reset to automatic** undoes a change.
- **Apply to**: all websites, Google Docs, Google Sheets, Google Slides.
- **Darkness**: Black, Soft (default) or Dim.
- **Use a site's own dark theme**: on by default.
- **Skip sites that are already dark**: on by default.
- **Keep images in true colour**: photos and videos aren't inverted, just dimmed a little.

**Alt+Shift+D** (⌥⇧D on Mac) turns dark mode on or off for the current site. You can set a shortcut for "on or off everywhere" at `chrome://extensions/shortcuts`.

## How it works

| File | Job |
|---|---|
| `settings.js` | Settings, the per-site decision rules and the dark stylesheet |
| `content.js` | Picks a mode for each page: the site's own dark theme, a dark version, or off. Keeps photos, swatches, brand colours and dark sections in true colour |
| `native-main.js` | Tells a site's own scripts the computer is in dark mode, so sites with a dark theme show it |
| `page-canvas.js` | Docs, Sheets and Slides: keeps pictures and text colours right on the document canvas |
| `background.js` | Registers the stylesheet Chrome adds before a page paints, shortcuts, the OFF badge, the welcome page |
| `css/*.css` | That pre-paint stylesheet, generated from `settings.js` by `tools/build-css.mjs` |
| `popup.*`, `welcome.*` | The menu and the welcome page |
| `config.js` | Feedback, uninstall-survey and privacy-policy links (empty ones are hidden) |

- **Site's own dark theme:** conditions like `prefers-color-scheme: dark` in the site's stylesheets are swapped with `light`, and `matchMedia` answers the same way for the site's scripts. If the page then turns dark and its text is readable, that's used and remembered.
- **Dark version:** the page is inverted with a CSS filter (`invert` plus `hue-rotate(180deg)`, so hues stay the same). Photos, videos, colour swatches, small strongly coloured elements (brand buttons, badges) and dark sections (banners, code blocks) are inverted back. Big coloured areas get a dark version, the way a designer would do it.
- **Docs and Sheets:** they draw on a `<canvas>`. Photos are pre-inverted as they're drawn. Text, highlight and cell colours are adjusted as they're drawn so they keep their hue after the inversion. The adjustment is checked against Chrome's own filter first and switched off if they ever disagree.
- **No white flash:** Chrome adds the dark stylesheet before the page paints. Sites remembered as dark, or as having their own theme, are left out of it.
- **Frames** (embedded posts, comment boxes): photos inside them stay true colour too.
- **Unaffected:** printing, fullscreen video and pop-up dialogs are handled separately.

After changing `settings.js` or the stylesheet, run `node tools/build-css.mjs`.

## Privacy

There are no servers, analytics or network requests. Settings are kept in Chrome's storage. Read the [privacy policy](https://docs.google.com/document/d/e/2PACX-1vQz-k_JNTGxkHLZGns4iN-SmLpUDpvF84QSifJVKL-NudRX-ysRPE_gcTpE1SDTqXdp_PGi_b5F9kos/pub).

## Feedback

Found a site that looks wrong? [Open an issue](../../issues) or email nightman.ext@gmail.com.

## Known limits

- **Very saturated colours** in photos and buttons look slightly muted on sites Nightman darkens itself. This is a limit of filter-based dark mode. Sites using their own dark theme aren't affected.
- **Product photos with a white background** stay light, dimmed a little.
- **Emoji** drawn as text look darker than usual.
- **Pictures already on screen in an open Doc** update after you reload the tab when you change settings.
- **Native dropdown menus** follow your computer's light or dark setting on Mac.
- Chrome doesn't allow extensions on `chrome://` pages, the Chrome Web Store or the built-in PDF viewer.

## Licence

MIT. See [LICENSE](LICENSE).
