// Shared by the content script, popup, welcome page and background worker.
// Decides whether, and how, a page is darkened, and builds the stylesheet.

globalThis.NM = (() => {
  const DEFAULTS = {
    enabled: true,          // master switch
    web: true,              // other websites (also needs Chrome's permission)
    docs: true,
    sheets: true,
    slides: false,
    theme: "soft",          // black | soft | dim
    trueColorImages: true,
    skipDarkSites: true,    // leave sites alone that are already dark
    nativeDark: true,       // switch on a site's own dark theme when it has one
    siteOverrides: {},      // { "example.com": "on" | "off" }
  };

  const APP_NAMES = { docs: "Google Docs", sheets: "Google Sheets", slides: "Google Slides" };
  const LOCAL = "Local files";

  function googleApp(url) {
    if (url.hostname !== "docs.google.com") return null;
    const p = url.pathname;
    if (p.startsWith("/document")) return "docs";
    if (p.startsWith("/spreadsheets")) return "sheets";
    if (p.startsWith("/presentation")) return "slides";
    return null;
  }

  // Chrome never lets extensions run on its own pages or the Web Store.
  function supported(url) {
    if (!/^(https?|file):$/.test(url.protocol)) return false;
    if (url.hostname === "chromewebstore.google.com") return false;
    if (url.hostname === "chrome.google.com" && url.pathname.startsWith("/webstore")) return false;
    return true;
  }

  function siteKey(url) {
    return url.protocol === "file:" ? LOCAL : url.hostname.replace(/^www\./, "");
  }

  // siteModes remembers what a site looked like last time:
  //   "dark"   the site is dark on its own
  //   "native" the site has its own dark theme, which Nightman switches on
  function modeOf(siteModes, key) {
    const v = (siteModes || {})[key];
    return v && v.m;
  }

  // What happens with no per-site override.
  function decideAuto(s, url, siteModes = {}) {
    const app = googleApp(url);
    if (app) return s[app] ? { on: true, reason: "app-on", mode: "invert", app } : { on: false, reason: "app-off", mode: "off", app };
    if (!s.web) return { on: false, reason: "web-off", mode: "off" };
    const m = modeOf(siteModes, siteKey(url));
    if (m === "native" && s.nativeDark) return { on: true, reason: "native", mode: "native" };
    if (m === "dark" && s.skipDarkSites) return { on: false, reason: "already-dark", mode: "off" };
    return { on: true, reason: "auto-on", mode: "invert" };
  }

  function decide(s, url, siteModes = {}) {
    if (!supported(url)) return { on: false, reason: "unsupported", mode: "off" };
    if (!s.enabled) return { on: false, reason: "disabled", mode: "off" };
    const o = (s.siteOverrides || {})[siteKey(url)];
    if (o === "on") return { on: true, reason: "site-on", mode: "invert" };
    if (o === "off") return { on: false, reason: "site-off", mode: "off" };
    return decideAuto(s, url, siteModes);
  }

  // Storage changes that flip dark mode for this page's site.
  // Stores an override only when the result differs from the automatic choice.
  function toggleSitePatch(s, url, siteModes = {}) {
    const key = siteKey(url);
    const overrides = { ...(s.siteOverrides || {}) };
    if (!s.enabled) {
      // Extension is off: turn it back on and make sure this site ends up dark.
      if (overrides[key] === "off") delete overrides[key];
      if (!decide({ ...s, enabled: true, siteOverrides: overrides }, url, siteModes).on) overrides[key] = "on";
      return { enabled: true, siteOverrides: overrides };
    }
    const target = !decide(s, url, siteModes).on;
    delete overrides[key];
    if (decideAuto(s, url, siteModes).on !== target) overrides[key] = target ? "on" : "off";
    return { siteOverrides: overrides };
  }

  // ---- Stylesheet ----
  //
  // The page is inverted with a CSS filter (invert + hue-rotate keeps hues,
  // so blue links stay blue). Pictures, colour swatches and brand-coloured
  // buttons are inverted a second time so they keep their true colours.
  // This is the only approach that works on Google Docs and Sheets, which
  // draw the document on a <canvas>.

  const INVERT = "invert(1) hue-rotate(180deg)";
  // tone: applied to the whole page. photo: brightness for pictures, so
  // bright photos don't glare on a dark page.
  const THEMES = {
    black: { tone: "", photo: 0.85 },                              // #000 background
    soft: { tone: "contrast(0.88)", photo: 0.9 },                  // ~#0f0f0f background
    dim: { tone: "contrast(0.8) brightness(1.12)", photo: 0.95 },  // ~#1c1c1c background
  };

  // Kept in exact colour: colour pickers in Google apps, and what content.js
  // tags (shop swatches, brand-coloured buttons, dark sections).
  const SWATCHES = [
    ".goog-palette-colorswatch",
    "[class*='colorpalette-colorswatch-color']",
    "[class*='color-palette-swatch']",
    "[data-nm-keep=swatch]",
    "[data-nm-keep=accent]",
    "[data-nm-keep=dark]",
  ];
  // SVG images are left to follow the theme: they're usually logos, wordmarks
  // and diagrams drawn in dark ink, which would vanish on a dark page.
  const MEDIA = [
    "img:not([src*='.svg' i]):not([src^='data:image/svg' i])",
    "video",
    "[style*='url(']:not([style*='.svg' i]):not([style*='image/svg' i])",
    "[data-nm-keep=photo]",
  ];
  // Extra media on regular websites (on Docs these elements hold UI).
  const WEB_MEDIA = [
    "svg image",
    "embed",
    "object",
    "iframe[src*='youtube.com']",
    "iframe[src*='youtube-nocookie.com']",
    "iframe[src*='player.vimeo.com']",
    "iframe[src*='google.com/maps']",
    "iframe[src*='open.spotify.com']",
    ".mapboxgl-canvas",
    ".maplibregl-canvas",
    ".gm-style canvas",
  ];

  // scope: selector for <html> that switches the rules on, e.g.
  //   :root[data-nm="on"]   the live stylesheet added by content.js
  //   :root:not([data-nm])  the copy Chrome adds before the page paints
  // sub: rules for a frame inside an already-inverted page (no page filter).
  function buildCss({ app = null, theme = "soft", trueColor = true, scope, sub = false }) {
    const t = THEMES[theme] || THEMES.soft;
    const photos = trueColor ? [...MEDIA, ...(app ? [] : WEB_MEDIA), ...(app === "slides" ? ["svg image"] : [])] : [];
    const exact = [...SWATCHES];
    const all = [...photos, ...exact].join(", ");
    const S = scope;
    const out = ["@media screen {"];
    if (!sub) {
      out.push(`${S} { background-color: #fff !important; filter: ${INVERT} ${t.tone} !important; }`);
    }
    if (photos.length) out.push(`${S} :is(${photos.join(", ")}) { filter: brightness(${t.photo}) ${INVERT} !important; }`);
    out.push(`${S} :is(${exact.join(", ")}) { filter: ${INVERT} !important; }`);
    // Don't double-invert a picture inside a picture.
    out.push(`${S} :is(${all}) :is(${all}) { filter: none !important; }`);
    if (!sub) {
      // Dialogs and popovers sit in Chrome's top layer, outside the <html> filter.
      out.push(`${S} :is(:modal, :popover-open) { filter: ${INVERT} ${t.tone} !important; }`);
      out.push(`${S} :is(:modal, :popover-open) :is(:modal, :popover-open) { filter: none !important; }`);
      // Native dropdown lists are drawn outside the page, so they get dark colours directly.
      out.push(`${S} select:not([multiple]):not([size]) :is(option, optgroup) { background-color: #202124 !important; color: #e8eaed !important; }`);
      // The page's main scrollbar is drawn outside the filter too.
      out.push(`${S} { scrollbar-color: #5f6368 #202124; }`);
      out.push(`${S} body { scrollbar-color: #a09c97 #dfdedb; }`);
    }
    // Fullscreen videos and slideshows are shown as they are.
    out.push(`${S}:has(:fullscreen) { filter: none !important; }`);
    out.push(`${S} :is(:fullscreen, :fullscreen *) { filter: none !important; }`);
    out.push("}");
    return out.join("\n") + "\n";
  }

  return { DEFAULTS, APP_NAMES, LOCAL, THEMES, googleApp, supported, siteKey, modeOf, decide, decideAuto, toggleSitePatch, buildCss };
})();
