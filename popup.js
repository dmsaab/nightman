const TOGGLES = ["enabled", "docs", "sheets", "slides", "trueColorImages", "skipDarkSites", "nativeDark"];
const ALL = { origins: ["<all_urls>"] };
const $ = (id) => document.getElementById(id);

const STATUS = {
  "auto-on": "On",
  "native": "On: using this site's own dark theme",
  "already-dark": "Off: this site is already dark",
  "web-off": "Off: “All websites” is turned off",
  "site-on": "Always on for this site",
  "site-off": "Always off for this site",
  "disabled": "Dark mode is off everywhere",
  "unsupported": "Chrome doesn't allow extensions on this page",
  "no-access": "Off: Nightman isn't allowed on this site yet",
};

let tabUrl = null;
let tabId = null;
let running = true;   // the page has Nightman's script (checked by asking it)
let settings = NM.DEFAULTS;
let siteModes = {};
let webAll = false;   // allowed on all websites
let siteAllowed = false;

const originPattern = (u) => (u.protocol === "file:" ? "file:///*" : `${u.origin}/*`);

async function load() {
  const [s, l, all, site] = await Promise.all([
    chrome.storage.sync.get(NM.DEFAULTS),
    chrome.storage.local.get({ siteModes: {} }),
    chrome.permissions.contains(ALL),
    tabUrl && !NM.googleApp(tabUrl) ? chrome.permissions.contains({ origins: [originPattern(tabUrl)] }) : Promise.resolve(true),
  ]);
  settings = s;
  siteModes = l.siteModes || {};
  webAll = all;
  siteAllowed = site;
  running = await ping();
  render();
}

// Pages that were open before Nightman was installed or allowed may not
// have its script yet.
async function ping() {
  if (tabId === null || !tabUrl) return true;
  try {
    const r = await chrome.tabs.sendMessage(tabId, { t: "ping" }, { frameId: 0 });
    return !!r;
  } catch {
    return false;
  }
}

function render() {
  const s = settings;
  for (const key of TOGGLES) $(key).checked = !!s[key];
  $("web").checked = !!s.web && webAll;
  $("webHint").hidden = webAll;
  for (const radio of document.querySelectorAll("input[name=theme]")) {
    radio.checked = radio.value === s.theme;
  }
  $("settings").classList.toggle("off", !s.enabled);
  renderSite();
}

function renderSite() {
  const toggle = $("siteToggle");
  $("siteAllow").hidden = true;
  $("siteReload").hidden = true;
  if (!tabUrl) {
    $("siteName").textContent = "This page";
    $("siteStatus").textContent = STATUS.unsupported;
    toggle.checked = false;
    toggle.disabled = true;
    $("siteReset").hidden = true;
    return;
  }
  const app = NM.googleApp(tabUrl);
  $("siteName").textContent = app ? NM.APP_NAMES[app] : NM.siteKey(tabUrl);
  toggle.disabled = false;
  if (!siteAllowed) {
    $("siteStatus").textContent = STATUS["no-access"];
    toggle.checked = false;
    $("siteAllow").hidden = false;
    $("siteReset").hidden = true;
    return;
  }
  const d = NM.decide(settings, tabUrl, siteModes);
  $("siteReload").hidden = running;
  if (!running && settings.enabled) {
    $("siteStatus").textContent = "Reload this page to let Nightman work on it";
    // Until the page has Nightman the switch can't show anything real, and
    // clicking it would quietly turn the site off.
    toggle.checked = false;
    toggle.disabled = true;
    $("siteReset").hidden = !(settings.siteOverrides || {})[NM.siteKey(tabUrl)];
    return;
  }
  $("siteStatus").textContent =
    d.reason === "app-on" ? "On" :
    d.reason === "app-off" ? `Off: the ${NM.APP_NAMES[app]} switch is off` :
    STATUS[d.reason] || "";
  toggle.checked = d.on;
  $("siteReset").hidden = !(settings.siteOverrides || {})[NM.siteKey(tabUrl)];
}

// ---- Events ----
// Docs draws pictures once; ones already on screen update after a reload.
function save(patch) {
  chrome.storage.sync.set(patch);
  if (tabUrl && NM.googleApp(tabUrl)) $("reloadHint").hidden = false;
}

// Chrome's permission prompt may close this popup; background.js finishes
// the job when permission is granted.
async function allowSite() {
  const granted = await chrome.permissions.request({ origins: [originPattern(tabUrl)] }).catch(() => false);
  if (granted) {
    siteAllowed = true;
    if (!NM.decide(settings, tabUrl, siteModes).on) save(NM.toggleSitePatch(settings, tabUrl, siteModes));
    reloadTab();
  }
  load();
}
async function reloadTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab) chrome.tabs.reload(tab.id);
}

for (const key of TOGGLES) {
  $(key).addEventListener("change", (e) => save({ [key]: e.target.checked }));
}
$("web").addEventListener("change", async (e) => {
  if (e.target.checked && !webAll) {
    e.target.checked = false;
    const granted = await chrome.permissions.request(ALL).catch(() => false);
    if (granted) save({ web: true });
    load();
    return;
  }
  save({ web: e.target.checked });
});
for (const radio of document.querySelectorAll("input[name=theme]")) {
  radio.addEventListener("change", (e) => {
    if (e.target.checked) save({ theme: e.target.value });
  });
}
$("siteToggle").addEventListener("change", (e) => {
  if (!tabUrl) return;
  if (!siteAllowed) {
    e.target.checked = false;
    allowSite();
    return;
  }
  save(NM.toggleSitePatch(settings, tabUrl, siteModes));
});
$("siteAllow").addEventListener("click", allowSite);
$("siteReload").addEventListener("click", () => { reloadTab(); window.close(); });
$("siteReset").addEventListener("click", () => {
  const overrides = { ...(settings.siteOverrides || {}) };
  delete overrides[NM.siteKey(tabUrl)];
  save({ siteOverrides: overrides });
});
if (NM_CONFIG.feedbackUrl) {
  $("feedback").hidden = false;
  $("feedback").addEventListener("click", (e) => {
    e.preventDefault();
    chrome.tabs.create({ url: NM_CONFIG.feedbackUrl });
  });
}

// Shows the shortcut actually set in Chrome: ⌥⇧D on Mac, Alt+Shift+D elsewhere,
// or whatever the user changed it to.
async function showShortcut() {
  const el = $("shortcut");
  const isMac = /Mac/i.test(navigator.userAgent);
  let keys = isMac ? "⌥⇧D" : "Alt+Shift+D";
  try {
    const cmd = (await chrome.commands.getAll()).find((c) => c.name === "toggle-site");
    if (cmd) keys = cmd.shortcut;
  } catch {}
  el.textContent = "";
  if (!keys) {
    el.textContent = "Set a shortcut at chrome://extensions/shortcuts";
    return;
  }
  const NAMES = { "⌥": "Option", "⇧": "Shift", "⌘": "Command", "⌃": "Control" };
  const parts = keys.includes("+") ? keys.split("+") : [...keys].map((k) => NAMES[k] || k);
  parts.forEach((k, i) => {
    if (i) el.append("+");
    const kbd = document.createElement("kbd");
    kbd.textContent = k;
    el.append(kbd);
  });
  el.append(" turns dark mode on or off for this site");
}
showShortcut();

// Stay in sync with the keyboard shortcut and with already-dark detection.
chrome.storage.onChanged.addListener(load);
chrome.permissions.onAdded.addListener(load);
chrome.permissions.onRemoved.addListener(load);

(async () => {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const u = tab && tab.url ? new URL(tab.url) : null;
    tabId = tab ? tab.id : null;
    tabUrl = u && NM.supported(u) ? u : null;
  } catch {
    tabUrl = null;
  }
  load();
})();
