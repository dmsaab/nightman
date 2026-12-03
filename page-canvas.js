// Runs in the page itself on Google Docs, Sheets and Slides, before Google's
// own scripts.
//
// These apps draw the document on a <canvas>, and the whole page is
// inverted by Nightman's stylesheet. Two fixes make the result look right:
//
// 1. Pictures: each photo is pre-inverted as it's drawn, so the page-wide
//    inversion turns it back into true colour (slightly dimmed, so it
//    doesn't glare).
// 2. Text, highlight and cell colours: inversion keeps hues only roughly
//    (pure blue text turns almost white). Each colour is adjusted as it's
//    drawn so that, after inversion, it lands on the same hue and
//    saturation, made light enough to read (text) or dark enough to sit
//    behind text (highlights and cell fills). Greys are left as they are.
//
// content.js says what to do through <html data-nm-photos data-nm-ink>, and
// mirrors it in localStorage so the first frames are right too.

(() => {
  if (window.__nightmanCanvas) return;
  window.__nightmanCanvas = true;

  const data = () => (document.documentElement ? document.documentElement.dataset : {});
  const PRE_INVERT = "invert(1) hue-rotate(180deg)";
  const MIN_SIZE = 48;
  const start = {};
  try {
    start.photos = localStorage.getItem("nm-photos");
    start.ink = localStorage.getItem("nm-ink");
  } catch {}

  const photoLevel = () => {
    const v = data().nmPhotos || start.photos || "0.9";
    return v === "off" ? 0 : parseFloat(v) || 1;
  };
  const inkTheme = () => {
    const v = data().nmInk || start.ink || "soft";
    return v === "off" ? null : v;
  };

  const proto = CanvasRenderingContext2D.prototype;

  // ---- 1. Pictures ----
  const isPhoto = (src) =>
    (src instanceof HTMLImageElement && src.naturalWidth >= MIN_SIZE && src.naturalHeight >= MIN_SIZE) ||
    src instanceof HTMLVideoElement;
  const drawImage = proto.drawImage;
  proto.drawImage = function (src, ...args) {
    const level = isPhoto(src) ? photoLevel() : 0;
    if (!level) return drawImage.call(this, src, ...args);
    const previous = this.filter;
    const pre = `${level < 1 ? `brightness(${level}) ` : ""}${PRE_INVERT}`;
    this.filter = previous && previous !== "none" ? `${previous} ${pre}` : pre;
    try {
      return drawImage.call(this, src, ...args);
    } finally {
      this.filter = previous;
    }
  };

  // ---- 2. Colours ----
  // The page filter, as maths: invert, hue-rotate(180deg), then the theme's
  // contrast and brightness. Checked against Chrome's own filter before use.
  const TONE = {
    black: { css: "", c: 1, b: 1 },
    soft: { css: "contrast(0.88)", c: 0.88, b: 1 },
    dim: { css: "contrast(0.8) brightness(1.12)", c: 0.8, b: 1.12 },
  };
  const HR = [
    [-0.574, 1.43, 0.144],
    [0.426, 0.43, 0.144],
    [0.426, 1.43, -0.856],
  ];
  const HR_INV = invert3(HR);
  const clamp = (x, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
  const mul = (m, v) => m.map((row) => row[0] * v[0] + row[1] * v[1] + row[2] * v[2]);

  function invert3(m) {
    const [[a, b, c], [d, e, f], [g, h, i]] = m;
    const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
    const det = a * A + b * B + c * C;
    return [
      [A / det, -(b * i - c * h) / det, (b * f - c * e) / det],
      [B / det, (a * i - c * g) / det, -(a * f - c * d) / det],
      [C / det, -(a * h - b * g) / det, (a * e - b * d) / det],
    ];
  }
  function filterOf(p, t) {
    const hr = mul(HR, p.map((x) => 1 - x)).map((x) => clamp(x));
    return hr.map((x) => clamp(t.b * clamp(t.c * (x - 0.5) + 0.5)));
  }
  function preimage(y, t) {
    const z = y.map((v) => (v / t.b - 0.5) / t.c + 0.5);
    return mul(HR_INV, z).map((x) => 1 - x);
  }

  // sRGB <-> OKLab
  const lin = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const gam = (v) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
  function toLab(rgb) {
    const [r, g, b] = rgb.map(lin);
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [
      0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
      1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
    ];
  }
  function fromLab([L, A, B]) {
    const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
    const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
    const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
    return [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
    ].map(gam);
  }

  // The colour to draw so that, after the page filter, the user sees `rgb`'s
  // hue and saturation at a readable lightness. null = leave as is.
  // Text is kept light enough to read on the dark page; fills (highlights,
  // cell colours) keep the lightness inversion gives them.
  const RANGE = { fill: [0.22, 0.9], text: [0.74, 0.92] };
  function adjust(rgb, t, use) {
    const [, a, b] = toLab(rgb);
    const chroma = Math.hypot(a, b);
    if (chroma < 0.035) return null; // greys: the filter already gets them right
    const L = clamp(toLab(filterOf(rgb, t))[0], ...RANGE[use]);
    const ok = (k) => {
      const target = fromLab([L, a * k, b * k]);
      if (target.some((v) => !(v >= -0.002 && v <= 1.002))) return null;
      const pre = preimage(target, t);
      if (pre.some((v) => !(v >= -0.002 && v <= 1.002))) return null;
      const p = pre.map((v) => clamp(v));
      const back = filterOf(p, t);
      return back.every((v, i) => Math.abs(v - target[i]) < 0.012) ? p : null;
    };
    let best = ok(1);
    if (!best) {
      let lo = 0, hi = 1;
      best = ok(0);
      for (let i = 0; i < 9; i++) {
        const k = (lo + hi) / 2, p = ok(k);
        if (p) { best = p; lo = k; } else hi = k;
      }
    }
    return best;
  }

  // Compares the maths with Chrome's real filter once per theme. If they
  // disagree (a future Chrome change), colours are left alone.
  const trusted = {};
  function trust(theme) {
    if (theme in trusted) return trusted[theme];
    let ok = false;
    try {
      const t = TONE[theme];
      const c = document.createElement("canvas");
      c.width = c.height = 1;
      const ctx = c.getContext("2d", { willReadFrequently: true });
      ok = [[1, 0, 0], [0, 0.4, 1], [1, 0.9, 0], [0.2, 0.6, 0.3], [0.6, 0.2, 0.7]].every((rgb) => {
        ctx.clearRect(0, 0, 1, 1);
        ctx.filter = `${PRE_INVERT} ${t.css}`.trim();
        fillSet.call(ctx, `rgb(${rgb.map((v) => Math.round(v * 255)).join(",")})`);
        ctx.fillRect(0, 0, 1, 1);
        const d = ctx.getImageData(0, 0, 1, 1).data;
        const want = filterOf(rgb.map((v) => Math.round(v * 255) / 255), t);
        return want.every((v, i) => Math.abs(v * 255 - d[i]) <= 6);
      });
    } catch {}
    trusted[theme] = ok;
    return ok;
  }

  const cache = new Map();
  function mapColor(value, theme, use) {
    const id = `${theme}|${use}|${value}`;
    let out = cache.get(id);
    if (out !== undefined) return out;
    out = value;
    let m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(value);
    let rgb = null, alpha = 1;
    if (m) rgb = [m[1], m[2], m[3]].map((h) => parseInt(h, 16) / 255);
    else if ((m = /^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)$/.exec(value))) {
      rgb = [m[1], m[2], m[3]].map((v) => v / 255);
      alpha = m[4] === undefined ? 1 : +m[4];
    }
    if (rgb) {
      const p = adjust(rgb, TONE[theme], use);
      if (p) {
        const [r, g, b] = p.map((v) => Math.round(v * 255));
        out = alpha === 1 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${alpha})`;
      }
    }
    if (cache.size > 4000) cache.clear();
    cache.set(id, out);
    return out;
  }

  // The colour each context was asked to use, before adjusting.
  const asked = { fillStyle: new WeakMap(), strokeStyle: new WeakMap() };
  const activeTheme = () => {
    const theme = inkTheme();
    return theme && TONE[theme] && trust(theme) ? theme : null;
  };

  function patchColor(prop) {
    const desc = Object.getOwnPropertyDescriptor(proto, prop);
    if (!desc || !desc.set) return null;
    Object.defineProperty(proto, prop, {
      configurable: true,
      enumerable: desc.enumerable,
      get: desc.get,
      set(value) {
        desc.set.call(this, value);
        asked[prop].delete(this);
        if (typeof value !== "string") return; // gradients and patterns
        const theme = activeTheme();
        if (!theme) return;
        try {
          const normal = desc.get.call(this);
          const mapped = mapColor(normal, theme, "fill");
          if (mapped !== normal) {
            asked[prop].set(this, normal);
            desc.set.call(this, mapped);
          }
        } catch {}
      },
    });
    return desc;
  }
  const fillDesc = patchColor("fillStyle");
  const strokeDesc = patchColor("strokeStyle");
  const fillSet = fillDesc ? fillDesc.set : () => {};

  // Text uses the lighter "text" version of the colour while it's drawn.
  function patchText(method, prop, desc) {
    const draw = proto[method];
    if (!desc || typeof draw !== "function") return;
    proto[method] = function (...args) {
      const original = asked[prop].get(this);
      const theme = original && activeTheme();
      if (!theme) return draw.apply(this, args);
      const fillVersion = desc.get.call(this);
      try {
        desc.set.call(this, mapColor(original, theme, "text"));
        return draw.apply(this, args);
      } finally {
        desc.set.call(this, fillVersion);
      }
    };
  }
  patchText("fillText", "fillStyle", fillDesc);
  patchText("strokeText", "strokeStyle", strokeDesc);
})();
