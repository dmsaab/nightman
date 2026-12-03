const $ = (id) => document.getElementById(id);
const ALL = { origins: ["<all_urls>"] };

async function show() {
  const all = await chrome.permissions.contains(ALL);
  $("allowAll").hidden = all;
  $("notNow").hidden = all;
  $("allowedAll").hidden = !all;
}

$("allowAll").addEventListener("click", async () => {
  const granted = await chrome.permissions.request(ALL).catch(() => false);
  if (granted) await chrome.storage.sync.set({ web: true });
  show();
});

for (const [id, url] of [["feedback", NM_CONFIG.feedbackUrl], ["privacy", NM_CONFIG.privacyUrl]]) {
  if (!url) continue;
  $(id).hidden = false;
  $(id).href = url;
  $(id).target = "_blank";
  $(id).rel = "noopener";
}

chrome.permissions.onAdded.addListener(show);
chrome.permissions.onRemoved.addListener(show);
show();
