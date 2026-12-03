importScripts("settings.js", "config.js");

// Background worker:
// - registers the stylesheets Chrome adds before a page paints (no white flash)
// - keyboard shortcuts and the OFF badge
// - welcome page, uninstall survey link
// - tells frames inside a page whether the page around them is inverted

const ALL = "<all_urls>";
const APP_PATTERNS = {
  docs: "https://docs.google.com/document/*",
  sheets: "https://docs.google.com/spreadsheets/*",
  slides: "https://docs.google.com/presentation/*",
};
const DOCS_ALL = Object.values(APP_PATTERNS);

function hostPatterns(host) {
  if (host === NM.LOCAL) return ["file:///*"];
  if (!/^[a-z0-9.-]+$/i.test(host)) return [];
  return [`*://${host}/*`, `*://www.${host}/*`];
}

async function webOrigins() {
  const { origins = [] } = await chrome.permissions.getAll();
  if (origins.includes(ALL) || origins.includes("*://*/*")) return [ALL];
  return origins.filter((o) => !o.startsWith("https://docs.google.com/"));
}

async function wantedScripts() {
  const s = await chrome.storage.sync.get(NM.DEFAULTS);
  const { siteModes = {} } = await chrome.storage.local.get({ siteModes: {} });
  const origins = await webOrigins();
  const theme = NM.THEMES[s.theme] ? s.theme : "soft";
  const ov = s.siteOverrides || {};
  const want = [];
  if (!s.enabled) return want;

  // Google Docs, Sheets and Slides (content.js is listed in manifest.json there).
  const docsOv = ov["docs.google.com"];
  const apps = Object.keys(APP_PATTERNS).filter((a) => docsOv !== "off" && (docsOv === "on" || s[a]));
  if (apps.length) {
    want.push({ id: "nm-docs-css", css: [`css/docs-${theme}.css`], matches: apps.map((a) => APP_PATTERNS[a]), runAt: "document_start" });
  }

  // Other websites: only where Chrome has given permission.
  if (!origins.length) return want;
  want.push({
    id: "nm-web-js", js: ["settings.js", "content.js"], matches: origins, excludeMatches: DOCS_ALL,
    allFrames: true, runAt: "document_start",
  });
  const off = Object.keys(ov).filter((h) => ov[h] === "off").flatMap(hostPatterns);
  if (s.web) {
    const skip = Object.entries(siteModes)
      .filter(([h, v]) => !ov[h] && ((v.m === "dark" && s.skipDarkSites) || (v.m === "native" && s.nativeDark)))
      .flatMap(([h]) => hostPatterns(h));
    want.push({ id: "nm-web-css", css: [`css/web-${theme}.css`], matches: origins, excludeMatches: [...DOCS_ALL, ...off, ...skip], runAt: "document_start" });
    if (s.nativeDark) {
      want.push({ id: "nm-native", js: ["native-main.js"], world: "MAIN", matches: origins, excludeMatches: [...DOCS_ALL, ...off], runAt: "document_start" });
    }
  } else {
    const on = Object.keys(ov).filter((h) => ov[h] === "on" && h !== "docs.google.com").flatMap(hostPatterns);
    if (on.length) want.push({ id: "nm-web-css", css: [`css/web-${theme}.css`], matches: on, runAt: "document_start" });
  }
  return want;
}

async function sync() {
  const want = await wantedScripts();
  const existing = await chrome.scripting.getRegisteredContentScripts();
  const ids = existing.map((e) => e.id).filter((id) => id.startsWith("nm-"));
  if (ids.length) await chrome.scripting.unregisterContentScripts({ ids });
  if (!want.length) return;
  try {
    await chrome.scripting.registerContentScripts(want);
  } catch (e) {
    // A site name Chrome won't accept as a pattern: register without per-site lists.
    console.warn("Nightman: registering without site lists", e);
    const plain = want.map((w) => (w.excludeMatches ? { ...w, excludeMatches: DOCS_ALL } : w));
    await chrome.scripting.registerContentScripts(plain).catch((err) => console.warn("Nightman:", err));
  }
}

let timer = 0;
let chain = Promise.resolve();
function scheduleSync() {
  clearTimeout(timer);
  timer = setTimeout(() => { chain = chain.then(sync).catch((e) => console.warn("Nightman:", e)); }, 150);
}

// ---- Badge ----
function updateBadge(enabled) {
  chrome.action.setBadgeText({ text: enabled ? "" : "OFF" });
  chrome.action.setBadgeBackgroundColor({ color: "#5f6368" });
}
async function syncBadge() {
  const { enabled } = await chrome.storage.sync.get({ enabled: true });
  updateBadge(enabled);
}

// ---- Shortcuts ----
async function toggleSite() {
  // Pressing the shortcut gives temporary access to the current tab (activeTab).
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.url) return;
  const url = new URL(tab.url);
  if (!NM.supported(url)) return;
  const [s, l] = await Promise.all([
    chrome.storage.sync.get(NM.DEFAULTS),
    chrome.storage.local.get({ siteModes: {} }),
  ]);
  await chrome.storage.sync.set(NM.toggleSitePatch(s, url, l.siteModes));
  // Not allowed on this site yet: darken this visit anyway, using the
  // one-time access the shortcut gives.
  const allowed = NM.googleApp(url) || (await chrome.permissions.contains({ origins: [`${url.protocol === "file:" ? "file://" : url.origin}/*`] }));
  if (!allowed) {
    chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["settings.js", "content.js"] }).catch(() => {});
  }
}
async function toggleAll() {
  const { enabled } = await chrome.storage.sync.get({ enabled: true });
  await chrome.storage.sync.set({ enabled: !enabled });
}
chrome.commands.onCommand.addListener((command) => {
  if (command === "toggle-site") toggleSite();
  if (command === "toggle-all") toggleAll();
});

// ---- Tabs that were open before ----
// Chrome only adds content scripts to pages loaded after they're
// registered. Tabs already open when Nightman is installed, updated or given
// access get the scripts added now, so they don't need a reload.
async function injectOpenTabs() {
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    if (!tab.id) continue;
    // The address can be hidden right after an update; try anyway.
    let url = null;
    try { url = tab.url ? new URL(tab.url) : null; } catch {}
    if (url && !NM.supported(url)) continue;
    const app = url && NM.googleApp(url);
    const target = { tabId: tab.id, allFrames: !app };
    if (app) {
      chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["page-canvas.js"], world: "MAIN" }).catch(() => {});
    }
    // Fails quietly on sites Nightman isn't allowed on.
    chrome.scripting.executeScript({ target, files: ["settings.js", "content.js"] }).catch(() => {});
  }
}

// ---- Permissions ----
chrome.permissions.onAdded.addListener(async ({ origins = [] }) => {
  if (origins.includes(ALL)) {
    await chrome.storage.sync.set({ web: true });
  } else {
    // Allowed on one site: make sure it's on there even if "All websites" is off.
    const s = await chrome.storage.sync.get(NM.DEFAULTS);
    if (!s.web) {
      const overrides = { ...(s.siteOverrides || {}) };
      for (const o of origins) {
        try {
          const host = NM.siteKey(new URL(o.replace("*.", "").replace(/\/\*$/, "/")));
          if (host && host !== "docs.google.com") overrides[host] = "on";
        } catch {}
      }
      await chrome.storage.sync.set({ siteOverrides: overrides });
    }
  }
  scheduleSync();
  injectOpenTabs();
});
chrome.permissions.onRemoved.addListener(scheduleSync);

// ---- Settings changes ----
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "sync" && changes.enabled) updateBadge(changes.enabled.newValue);
  if (area === "sync" || (area === "local" && changes.siteModes)) scheduleSync();
});

// ---- Frames ----
// The top page reports its mode; frames inside it ask for it.
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  const tabId = sender.tab && sender.tab.id;
  if (tabId === undefined || !msg) return;
  const key = `tab${tabId}`;
  if (msg.t === "state" && sender.frameId === 0) {
    chrome.storage.session.set({ [key]: msg.mode });
    chrome.tabs.sendMessage(tabId, { t: "top", mode: msg.mode }).catch(() => {});
  }
  if (msg.t === "top?") {
    chrome.storage.session.get(key).then((v) => reply({ mode: v[key] || null }));
    return true;
  }
});
chrome.tabs.onRemoved.addListener((tabId) => chrome.storage.session.remove(`tab${tabId}`));

// ---- Install, update, startup ----
async function migrate() {
  // v2 kept a plain list of dark sites.
  const { darkSites } = await chrome.storage.local.get("darkSites");
  if (darkSites) {
    const siteModes = {};
    for (const [h, t] of Object.entries(darkSites)) siteModes[h] = { m: "dark", t };
    await chrome.storage.local.set({ siteModes });
    await chrome.storage.local.remove("darkSites");
  }
}
function setUninstallUrl() {
  if (NM_CONFIG.uninstallUrl) chrome.runtime.setUninstallURL(NM_CONFIG.uninstallUrl).catch(() => {});
}
chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  await migrate();
  syncBadge();
  setUninstallUrl();
  scheduleSync();
  injectOpenTabs();
  if (reason === "install") chrome.tabs.create({ url: "welcome.html" });
});
chrome.runtime.onStartup.addListener(() => {
  syncBadge();
  setUninstallUrl();
  scheduleSync();
});
