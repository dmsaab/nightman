// Runs in the page itself, before the site's own scripts, on regular websites.
//
// Many sites pick their theme in JavaScript by asking whether the computer
// is in dark mode. When it isn't, this answers as if it were, so a site that
// has its own dark theme shows it. Sites without one don't change, and
// Nightman builds a dark version for them instead (content.js).

(() => {
  if (window.__nightmanNative) return;
  window.__nightmanNative = true;

  const original = window.matchMedia;
  if (typeof original !== "function") return;
  let systemDark;
  try {
    systemDark = original.call(window, "(prefers-color-scheme: dark)").matches;
  } catch {
    return;
  }
  if (systemDark) return; // nothing to do: sites already see dark mode

  const ASK = /prefers-color-scheme/i;
  const RE = /prefers-color-scheme\s*:\s*(dark|light)/gi;
  const swap = (q) => q.replace(RE, (m, v) => m.slice(0, m.length - v.length) + (v.toLowerCase() === "dark" ? "light" : "dark"));
  // Off when the user turned dark mode off for this site after it loaded.
  const enabled = () => document.documentElement.dataset.nm !== "off";

  window.matchMedia = new Proxy(original, {
    apply(target, thisArg, args) {
      const query = args.length ? String(args[0]) : "";
      if (ASK.test(query) && enabled()) {
        // Tells content.js the page checked, so it remembers the site has its own theme.
        document.documentElement.dataset.nmAsked = "1";
        return Reflect.apply(target, thisArg, [swap(query), ...args.slice(1)]);
      }
      return Reflect.apply(target, thisArg, args);
    },
  });
})();
