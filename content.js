// Nightman content script (settings.js is loaded first).
//
// For each page it picks one of three modes:
//   native  the site has its own dark theme: switch it on
//   invert  build a dark version: invert the page, then put pictures,
//           colour swatches and brand-coloured buttons back to true colour
//   off     leave the page alone (already dark, or turned off)
//
// Chrome also adds a copy of the invert stylesheet before the page paints
// (registered by background.js), so pages don't flash white. It applies only
// until this script marks <html data-nm="...">.

(() => {
  // Runs once per extension instance. After the extension is reloaded or
  // updated, chrome.runtime is a new object, so a fresh copy can take over.
  if (globalThis.__nightman === chrome.runtime && chrome.runtime.id) return;
  globalThis.__nightman = chrome.runtime;

  const url = new URL(location.href);
  if (!NM.supported(url)) return;

  const root = document.documentElement;
  const isTop = window === window.top;
  const app = isTop ? NM.googleApp(url) : null;
  const key = NM.siteKey(url);
  const STYLE_ID = "nm-style";
  const SCHEME_ID = "nm-scheme";
  const debug = root.hasAttribute("data-nm-debug");

  // ---- Stylesheet ----
  function ensureStyle(id, css) {
    let el = document.getElementById(id);
    if (!el) {
      el = document.createElement("style");
      el.id = id;
    }
    if (el.textContent !== css) el.textContent = css;
    // At document_start <head> may not exist yet; <html> always does.
    // Re-append if a site's script replaced <head> and dropped our style.
    if (!el.isConnected) (document.head || root).appendChild(el);
  }
  function removeStyle(id) {
    const el = document.getElementById(id);
    if (el) el.remove();
  }
  // Keep our style if a site rebuilds <head>.
  new MutationObserver(() => {
    if (root.dataset.nm === "on" && lastCss && !document.getElementById(STYLE_ID)) ensureStyle(STYLE_ID, lastCss);
  }).observe(root, { childList: true });
  let lastCss = "";

  // ---- Colours ----
  const probe = document.createElement("canvas").getContext("2d", { willReadFrequently: true });

  // Any CSS colour -> [r, g, b, a] with r, g, b 0-255 and a 0-1.
  function rgba(color) {
    const m = /^rgba?\((\d+(?:\.\d+)?),\s*(\d+(?:\.\d+)?),\s*(\d+(?:\.\d+)?)(?:,\s*([\d.]+))?\)$/.exec(color);
    if (m) return [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : +m[4]];
    if (color === "transparent") return [0, 0, 0, 0];
    probe.clearRect(0, 0, 1, 1);
    probe.fillStyle = "rgba(0,0,0,0)";
    probe.fillStyle = color;
    probe.fillRect(0, 0, 1, 1);
    const d = probe.getImageData(0, 0, 1, 1).data;
    return [d[0], d[1], d[2], d[3] / 255];
  }
  const luminance = ([r, g, b]) => {
    const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const isDark = ([r, g, b]) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 < 0.4;
  const contrast = (a, b) => {
    const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
  };
  // Strong, saturated colours, like a brand button. Pale tints don't count.
  function isVivid([r, g, b]) {
    const max = Math.max(r, g, b) / 255, min = Math.min(r, g, b) / 255;
    const l = (max + min) / 2, d = max - min;
    if (d < 0.25) return false;
    const s = d / (1 - Math.abs(2 * l - 1));
    return s >= 0.45 && l >= 0.2 && l <= 0.72;
  }

  // ---- Already-dark detection ----
  function backgroundBehind(el) {
    for (; el; el = el.parentElement) {
      const c = rgba(getComputedStyle(el).backgroundColor);
      if (c[3] > 0.5) return c;
    }
    return null;
  }
  const POINTS = [[0.5, 0.5], [0.5, 0.2], [0.5, 0.8], [0.2, 0.5], [0.8, 0.5]];
  function canvasIsDark() {
    const scheme = getComputedStyle(root).colorScheme || "";
    return scheme.includes("dark") && (!scheme.includes("light") || matchMedia("(prefers-color-scheme: dark)").matches);
  }
  // Reads the page's own colours (filters don't change computed styles).
  function looksDark() {
    if (!document.body) return null;
    let dark = 0;
    for (const [x, y] of POINTS) {
      const el = document.elementFromPoint(innerWidth * x, innerHeight * y);
      const bg = el ? backgroundBehind(el) : null;
      if (bg ? isDark(bg) : canvasIsDark()) dark++;
    }
    return dark > POINTS.length / 2;
  }
  // Text stays readable against its background.
  function readable() {
    let ok = 0, seen = 0;
    for (const [x, y] of POINTS) {
      const el = document.elementFromPoint(innerWidth * x, innerHeight * y);
      if (!el || !el.textContent.trim()) continue;
      const bg = backgroundBehind(el) || (canvasIsDark() ? [18, 18, 18] : [255, 255, 255]);
      seen++;
      if (contrast(rgba(getComputedStyle(el).color), bg) >= 3) ok++;
    }
    return seen === 0 || ok * 2 >= seen;
  }

  // ---- The site's own dark theme ----
  // Many sites ship a dark theme behind "prefers-color-scheme: dark" and
  // only show it when the computer is in dark mode. Swapping "dark" and
  // "light" in those conditions switches the site's theme on, exactly as its
  // designers made it. (native-main.js does the same for page scripts.)
  const native = (() => {
    const RE = /prefers-color-scheme\s*:\s*(dark|light)/gi;
    const swap = (t) => t.replace(RE, (m, v) => m.slice(0, m.length - v.length) + (v.toLowerCase() === "dark" ? "light" : "dark"));
    const has = (t) => /prefers-color-scheme/i.test(t);
    const hasDark = (t) => /prefers-color-scheme\s*:\s*dark/i.test(t);
    const swapped = new Set(); // media lists and elements we changed
    let active = false, darkRules = 0, observer = null;
    const systemDark = matchMedia("(prefers-color-scheme: dark)").matches;

    function swapList(list) {
      if (!list || swapped.has(list) || !has(list.mediaText)) return;
      if (hasDark(list.mediaText)) darkRules++;
      list.mediaText = swap(list.mediaText);
      swapped.add(list);
    }
    function walkRules(rules) {
      for (const r of rules) {
        if (r.media && r.type !== CSSRule.IMPORT_RULE) swapList(r.media);
        if (r.type === CSSRule.IMPORT_RULE) {
          swapList(r.media);
          try { if (r.styleSheet) walkRules(r.styleSheet.cssRules); } catch {}
        }
        if (r.cssRules) walkRules(r.cssRules);
      }
    }
    function walkSheet(sheet) {
      try { walkRules(sheet.cssRules); } catch {} // other sites' stylesheets can't be read
    }
    function swapAttr(el) {
      if (swapped.has(el) || !has(el.media || "")) return;
      if (hasDark(el.media)) darkRules++;
      el.media = swap(el.media);
      swapped.add(el);
    }
    function scan() {
      for (const el of document.querySelectorAll("link[media], style[media], source[media]")) swapAttr(el);
      for (const sheet of document.styleSheets) walkSheet(sheet);
      for (const sheet of document.adoptedStyleSheets || []) walkSheet(sheet);
    }
    let pending = 0;
    function later() {
      if (pending) return;
      pending = setTimeout(() => { pending = 0; if (active) scan(); }, 50);
    }
    function on() {
      if (systemDark) return 0; // the site already shows its dark theme
      active = true;
      scan();
      if (!observer) {
        observer = new MutationObserver((muts) => {
          for (const m of muts) for (const n of m.addedNodes) {
            if (n.nodeName === "LINK") n.addEventListener("load", later, { once: true });
            if (n.nodeName === "STYLE" || n.nodeName === "LINK" || n.nodeName === "SOURCE") later();
          }
        });
        observer.observe(root, { childList: true, subtree: true });
        addEventListener("load", later, { once: true });
      }
      return darkRules;
    }
    function off() {
      active = false;
      if (observer) observer.disconnect();
      observer = null;
      for (const x of swapped) {
        if (x instanceof Element) x.media = swap(x.media);
        else x.mediaText = swap(x.mediaText);
      }
      swapped.clear();
      darkRules = 0;
    }
    // <meta name="color-scheme" content="light dark"> or color-scheme in CSS.
    function declaresDark() {
      const meta = document.querySelector("meta[name='color-scheme' i]");
      const scheme = (meta && meta.content) || getComputedStyle(root).colorScheme || "";
      return /dark/i.test(scheme);
    }
    function scheme(onOff) {
      if (onOff && declaresDark() && !systemDark) ensureStyle(SCHEME_ID, ":root { color-scheme: dark !important; }");
      else removeStyle(SCHEME_ID);
    }
    return { on, off, scheme, declaresDark, get systemDark() { return systemDark; } };
  })();

  // ---- True colours on regular websites ----
  // Tags elements whose colour matters so the stylesheet can flip them back:
  //   photo   pictures set as CSS backgrounds
  //   accent  small, strongly coloured things: brand buttons, badges, tags
  //   swatch  colour choices in shops ("Silver", "Midnight")
  //   dark    dark sections on a light page, kept dark
  const scanner = (() => {
    const HINT = /colou?r|swatch|shade|finish|tint|variant/i;
    const SKIP = new Set(["SCRIPT", "STYLE", "LINK", "META", "NOSCRIPT", "TEMPLATE", "IMG", "VIDEO", "CANVAS", "IFRAME", "svg", "SVG", "PICTURE", "OBJECT", "EMBED", "HEAD"]);
    let running = false, scheduled = false, observer = null;
    const queue = []; // TreeWalkers and single elements
    const stats = { ms: 0, elements: 0, tagged: 0 };

    function hinted(el) {
      for (let i = 0; el && i < 4; i++, el = el.parentElement) {
        const text = `${el.getAttribute("class") || ""} ${el.id || ""} ${el.getAttribute("aria-label") || ""} ${el.getAttribute("title") || ""} ${el.getAttribute("data-testid") || ""}`;
        if (HINT.test(text)) return true;
      }
      return false;
    }

    function classify(el) {
      stats.elements++;
      const cs = getComputedStyle(el);
      if (cs.display === "none") return "skip";
      const bgImage = cs.backgroundImage;
      const bgColor = cs.backgroundColor;
      if (bgImage === "none" && (bgColor === "rgba(0, 0, 0, 0)" || bgColor === "transparent")) return;
      const r = el.getBoundingClientRect();
      const w = r.width, h = r.height;
      if (w < 6 || h < 6) return;
      let kind = null;
      if (bgImage !== "none") {
        const isPhoto = /url\(/.test(bgImage) && !/\.svg|image\/svg/i.test(bgImage);
        if (isPhoto && w >= 48 && h >= 48) kind = "photo";
        else if (isPhoto && w <= 72 && h <= 72 && hinted(el)) kind = "swatch";
        else if (/gradient/.test(bgImage)) {
          const stops = bgImage.match(/rgba?\([^)]*\)/g) || [];
          const cols = stops.map(rgba).filter((c) => c[3] > 0.8);
          if (cols.length && cols.every(isVivid) && small(w, h)) kind = "accent";
        }
      }
      if (!kind) {
        const c = rgba(bgColor);
        if (c[3] >= 0.85) {
          if (isVivid(c) && small(w, h)) kind = "accent";
          else if (luminance(c) < 0.05 && w * h >= 12000 && w >= 160 && h >= 36 && !el.matches("a, button, [role=button]") && !isDarkBehind(el.parentElement)) kind = "dark";
          else if (w <= 72 && h <= 72 && w / h <= 2.5 && h / w <= 2.5 && !el.textContent.trim() && hinted(el)) kind = "swatch";
        }
      }
      if (!kind) {
        if (el.hasAttribute("data-nm-keep")) el.removeAttribute("data-nm-keep");
        return;
      }
      if (el.getAttribute("data-nm-keep") !== kind) el.setAttribute("data-nm-keep", kind);
      stats.tagged++;
      return "kept";
    }
    // A dark section on a light page (a banner, footer or code block) is
    // already dark: keep it as designed instead of turning it light.
    function isDarkBehind(el) {
      const bg = el ? backgroundBehind(el) : null;
      return bg ? isDark(bg) : canvasIsDark();
    }
    // Big blocks of colour (headers, hero banners) get a dark version
    // instead, like a designer would do.
    function small(w, h) {
      return w <= innerWidth * 0.6 && h <= 260 && w * h <= innerWidth * innerHeight * 0.12;
    }

    const filter = {
      acceptNode(el) {
        if (SKIP.has(el.nodeName)) return NodeFilter.FILTER_REJECT;
        const res = classify(el);
        return res ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
      },
    };

    const singles = new Set(); // elements whose class or style changed
    function enqueue(node, deep = true) {
      if (!running || node.nodeType !== 1 || SKIP.has(node.nodeName)) return;
      if (deep) queue.push(node);
      else if (!singles.has(node)) { singles.add(node); queue.push({ single: node }); }
      if (!scheduled) {
        scheduled = true;
        (window.requestIdleCallback || setTimeout)(work, { timeout: 400 });
      }
    }
    function work() {
      scheduled = false;
      const t0 = performance.now();
      const end = t0 + 12;
      try {
        while (queue.length && running) {
          let item = queue[0];
          if (item.single) {
            singles.delete(item.single);
            if (item.single.isConnected) classify(item.single);
            queue.shift();
            if (performance.now() > end) break;
            continue;
          }
          if (item instanceof Element) {
            // A new subtree: check its root, then walk inside it.
            if (!item.isConnected) { queue.shift(); continue; }
            const res = classify(item);
            queue[0] = res ? null : document.createTreeWalker(item, NodeFilter.SHOW_ELEMENT, filter);
            item = queue[0];
            if (!item) { queue.shift(); continue; }
          }
          let done = true;
          while (item.nextNode()) {
            if (performance.now() > end) { done = false; break; }
          }
          if (done) queue.shift();
          else break;
        }
      } finally {
        stats.ms += performance.now() - t0;
      }
      if (queue.length && running) {
        scheduled = true;
        (window.requestIdleCallback || setTimeout)(work, { timeout: 400 });
      } else if (debug) {
        root.setAttribute("data-nm-stats", JSON.stringify({ ms: Math.round(stats.ms * 10) / 10, elements: stats.elements, tagged: stats.tagged }));
      }
    }

    function start() {
      if (running) return;
      running = true;
      const begin = () => {
        if (!running) return;
        enqueue(document.body || root);
        observer = new MutationObserver((muts) => {
          for (const m of muts) {
            if (m.type === "childList") m.addedNodes.forEach(enqueue);
            else if (m.target.nodeType === 1 && !(m.target.parentElement && m.target.parentElement.closest("[data-nm-keep]"))) {
              enqueue(m.target, false);
            }
          }
        });
        observer.observe(document.body || root, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "style"] });
      };
      if (document.body) begin();
      else document.addEventListener("DOMContentLoaded", begin, { once: true });
    }
    function stop() {
      running = false;
      queue.length = 0;
      singles.clear();
      if (observer) observer.disconnect();
      observer = null;
    }
    return { start, stop };
  })();

  // ---- Frames inside a page ----
  // A frame (an embedded post, a comment box) is inverted along with the
  // page around it, so inside it only pictures need flipping back.
  if (!isTop) {
    const KEPT = /(^|\.)(youtube\.com|youtube-nocookie\.com|vimeo\.com|spotify\.com)$/;
    const keptHost = (h) => KEPT.test(h);
    const inKept =
      keptHost(url.hostname) ||
      (url.hostname.endsWith("google.com") && url.pathname.startsWith("/maps")) ||
      [...(location.ancestorOrigins || [])].slice(0, -1).some((o) => { try { return keptHost(new URL(o).hostname); } catch { return false; } });
    if (inKept) return;

    let settings = null, topMode = null;
    const render = () => {
      if (settings && settings.enabled && topMode === "invert") {
        ensureStyle(STYLE_ID, NM.buildCss({ theme: settings.theme, trueColor: settings.trueColorImages, scope: ':root[data-nm="sub"]', sub: true }));
        root.dataset.nm = "sub";
        scanner.start();
      } else {
        removeStyle(STYLE_ID);
        delete root.dataset.nm;
        scanner.stop();
      }
    };
    const load = async () => {
      try {
        settings = await chrome.storage.sync.get(NM.DEFAULTS);
        const r = await chrome.runtime.sendMessage({ t: "top?" });
        topMode = r && r.mode;
        render();
      } catch {}
    };
    chrome.runtime.onMessage.addListener((msg) => {
      if (msg && msg.t === "top") { topMode = msg.mode; render(); }
    });
    chrome.storage.onChanged.addListener((c, area) => { if (area === "sync") load(); });
    load();
    return;
  }

  // ---- Top page ----
  let settings = null;
  let siteModes = {};
  let mode = null;

  // Docs and Sheets draw on a canvas; page-canvas.js reads these to keep
  // pictures and text colours right.
  function setCanvas(on, s) {
    const photos = on && s.trueColorImages ? String(NM.THEMES[s.theme]?.photo ?? 0.9) : "off";
    const ink = on ? (NM.THEMES[s.theme] ? s.theme : "soft") : "off";
    root.dataset.nmPhotos = photos;
    root.dataset.nmInk = ink;
    try {
      localStorage.setItem("nm-photos", photos);
      localStorage.setItem("nm-ink", ink);
    } catch {}
  }

  function setMode(next) {
    const s = settings;
    if (app) setCanvas(next === "invert", s);
    if (next === "invert") {
      native.off();
      native.scheme(false);
      lastCss = NM.buildCss({ app, theme: s.theme, trueColor: s.trueColorImages, scope: ':root[data-nm="on"]' });
      ensureStyle(STYLE_ID, lastCss);
      root.dataset.nm = "on";
      if (!app) scanner.start();
    } else if (next === "native") {
      removeStyle(STYLE_ID);
      root.dataset.nm = "native";
      native.on();
      native.scheme(true);
      scanner.stop();
    } else {
      removeStyle(STYLE_ID);
      root.dataset.nm = "off";
      native.off();
      native.scheme(false);
      scanner.stop();
    }
    if (next !== mode) {
      mode = next;
      chrome.runtime.sendMessage({ t: "state", mode }).catch(() => {});
    }
  }

  function render() {
    if (settings) setMode(NM.decide(settings, url, siteModes).mode);
  }

  async function refresh() {
    try {
      const [s, l] = await Promise.all([
        chrome.storage.sync.get(NM.DEFAULTS),
        chrome.storage.local.get({ siteModes: {} }),
      ]);
      settings = s;
      siteModes = l.siteModes || {};
      render();
      if (document.readyState !== "loading") detect();
    } catch {
      // The extension was reloaded or removed; this old copy stops here.
    }
  }

  // Works out what the page looks like without Nightman. Runs in one go,
  // so nothing in between is ever painted.
  function evaluate() {
    const prev = root.dataset.nm;
    root.dataset.nm = "probe"; // switches all our page styles off
    native.off();
    native.scheme(false);
    let result = null;
    try {
      if (looksDark()) {
        // Dark already: on its own, or because the page asked whether the
        // computer is in dark mode (native-main.js answered yes).
        result = settings.nativeDark && root.dataset.nmAsked === "1" && !native.systemDark ? "native" : "dark";
      } else if (settings.nativeDark && !native.systemDark) {
        const rules = native.on();
        const declared = native.declaresDark();
        native.scheme(true);
        if ((rules > 0 || declared) && looksDark() && readable()) result = "native";
        else { native.off(); native.scheme(false); }
      }
    } finally {
      root.dataset.nm = prev;
    }
    return result;
  }

  function detect() {
    if (app || !settings || !document.body) return;
    const d = NM.decide(settings, url, siteModes);
    if (!["auto-on", "already-dark", "native"].includes(d.reason)) return;
    let result;
    try {
      result = evaluate();
    } catch {
      return;
    }
    const current = NM.modeOf(siteModes, key) || null;
    if (result !== current) {
      const next = { ...siteModes };
      if (result) next[key] = { m: result, t: Date.now() };
      else delete next[key];
      // Keep the remembered list small.
      const entries = Object.entries(next);
      if (entries.length > 1000) {
        entries.sort((a, b) => a[1].t - b[1].t).slice(0, entries.length - 1000).forEach(([k]) => delete next[k]);
      }
      siteModes = next;
      chrome.storage.local.set({ siteModes: next }).catch(() => {});
    }
    render();
  }

  // The menu asks whether this page is running, and in which mode.
  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (msg && msg.t === "ping") reply({ mode });
  });

  refresh();
  chrome.storage.onChanged.addListener((c, area) => {
    if (area === "sync" || (area === "local" && c.siteModes)) refresh();
  });
  document.addEventListener("DOMContentLoaded", () => { render(); detect(); }, { once: true });
  addEventListener("load", () => { detect(); setTimeout(detect, 1500); }, { once: true });
})();
