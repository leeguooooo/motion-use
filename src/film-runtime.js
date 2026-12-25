// Browser-only adapter: exact time in, exact picture out. No free-running animation loop.
(() => {
  const film = JSON.parse(document.getElementById("film-config").textContent);
  const canvas = document.getElementById("film-canvas"),
    ctx = canvas.getContext("2d");
  const view = {
    width: canvas.width,
    height: canvas.height,
    vertical: canvas.height > canvas.width,
    format: film.format,
  };
  // Where platform UI does not cover the picture. Portrait feeds (Douyin, TikTok, Xiaohongshu,
  // Reels, Shorts) put navigation on top, the author row, caption and like/comment bar at the
  // bottom and an action column on the right; keep text and key action inside this box.
  view.safe = view.vertical
    ? { x: canvas.width * 0.06, y: canvas.height * 0.1, w: canvas.width * 0.8, h: canvas.height * 0.66 }
    : { x: canvas.width * 0.05, y: canvas.height * 0.06, w: canvas.width * 0.9, h: canvas.height * 0.88 };
  const clamp = (x) => Math.max(0, Math.min(1, x));
  const ease = (x) => {
    const t = clamp(x);
    return t * t * (3 - 2 * t);
  };
  const motion = {
    clamp,
    ease,
    mix: (a, b, p) => a + (b - a) * p,
    progress: (time, start, duration) => clamp((time - start) / duration),
    ramp: (time, start, duration) => ease((time - start) / duration),
    spring: (time, start, speed = 12, damping = 8) => {
      const t = Math.max(0, time - start);
      return 1 - Math.exp(-damping * t) * Math.cos(speed * t);
    },
    hash: (n) => {
      const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
      return x - Math.floor(x);
    },
    beat: (time) => (time * film.bpm) / 60,
    round(c, x, y, w, h, r, fill, stroke) {
      c.beginPath();
      c.roundRect(x, y, w, h, Math.max(0, Math.min(r, w / 2, h / 2)));
      if (fill) {
        c.fillStyle = fill;
        c.fill();
      }
      if (stroke) {
        c.strokeStyle = stroke;
        c.stroke();
      }
    },
    text(
      c,
      text,
      x,
      y,
      size,
      color = "#151515",
      weight = 700,
      align = "left",
      maxWidth = Infinity,
      mono = false,
    ) {
      const family = mono ? '"Film Mono", "Film Sans"' : '"Film Sans"';
      c.font = `${weight} ${size}px ${family}`;
      if (c.measureText(text).width > maxWidth) {
        size *= maxWidth / c.measureText(text).width;
        c.font = `${weight} ${size}px ${family}`;
      }
      c.fillStyle = color;
      c.textAlign = align;
      c.textBaseline = "middle";
      c.fillText(text, x, y);
      return size;
    },
    line(c, x1, y1, x2, y2, color, width = 3) {
      c.strokeStyle = color;
      c.lineWidth = width;
      c.lineCap = "round";
      c.beginPath();
      c.moveTo(x1, y1);
      c.lineTo(x2, y2);
      c.stroke();
    },
  };
  // The drawing kit only adds names; the original helpers above keep their exact behavior.
  if (typeof window.__filmKit === "function")
    for (const [key, value] of Object.entries(window.__filmKit(view, film)))
      if (!Object.hasOwn(motion, key)) motion[key] = value;
  // Footage frames were extracted at build time; each sample time maps to one local image.
  const frameCache = new Map();
  const frameSrc = (v, time) => {
    let k = Math.floor((time - v.at) * v.fps + (v.frameOffset ?? 0) + 1e-6);
    if (time < v.at) {
      if (v.hold !== "first" || time < v.holdFrom) return null;
      k = 0;
    }
    if (v.hold === "last" && time >= v.at + (v.playLength ?? v.length) && time >= v.holdUntil) return null;
    if (time >= v.at + v.length && (v.hold !== "last" || time >= v.holdUntil)) return null;
    return `${v.dir}/${String(Math.min(k, v.frames - 1)).padStart(5, "0")}.${v.ext ?? "jpg"}`;
  };
  motion.video = (name, time) => {
    const v = film.videos?.[name];
    if (!v) throw new Error(`video "${name}" is not declared under film.json videos`);
    const src = frameSrc(v, time);
    return src ? (frameCache.get(src) ?? null) : null;
  };
  const frameIndex = (t) => Math.floor(t * film.fps + 1e-7);
  motion.activeShot = (t) => (film.shots ?? []).find((s) =>
    frameIndex(t) >= Math.round(s.start * film.fps) && frameIndex(t) < Math.round(s.end * film.fps)) ?? null;
  const setFrame = (t, outputTime = t) => {
    view.frame = frameIndex(outputTime);
    view.sampleTime = t;
    view.shot = motion.activeShot(t);
  };
  const sampleTimes = (time) => {
    const { samples, shutter } = film.motionBlur;
    const shot = motion.activeShot(time);
    const floor = shot ? shot.start : 0;
    return Array.from({ length: samples }, (_, i) =>
      Math.max(floor, time - (((samples - i - 0.5) / samples) * shutter) / film.fps),
    );
  };
  const missingFrames = (time) => {
    const at = Math.max(0, Math.min(film.duration, (Number(time) || 0) + (film.offset || 0)));
    const srcs = new Set();
    for (const v of Object.values(film.videos ?? {}))
      for (const s of sampleTimes(at)) {
        const src = frameSrc(v, s);
        if (src && !frameCache.has(src)) srcs.add(src);
      }
    return [...srcs];
  };
  const loadFrames = (srcs) =>
    Promise.all(
      srcs.map(async (src) => {
        const image = new Image();
        image.src = src;
        await image.decode();
        frameCache.set(src, image);
        // Keep a small window: workers seek forward, and blur needs only neighbours.
        if (frameCache.size > 24) frameCache.delete(frameCache.keys().next().value);
      }),
    );
  // still --guides: tint what platform UI would cover, so overlaps are visible in review frames.
  function drawGuides(c) {
    const { x, y, w, h } = view.safe,
      W = canvas.width,
      H = canvas.height;
    c.save();
    c.fillStyle = "rgba(255,40,40,0.28)";
    c.beginPath();
    c.rect(0, 0, W, H);
    c.rect(x, y, w, h);
    c.fill("evenodd");
    c.strokeStyle = "rgba(255,60,60,0.9)";
    c.lineWidth = Math.max(2, W / 640);
    c.setLineDash([12, 8]);
    c.strokeRect(x, y, w, h);
    c.restore();
  }
  const layer = document.createElement("canvas");
  layer.width = canvas.width;
  layer.height = canvas.height;
  const scratch = layer.getContext("2d");
  let ready = false,
    requested = 0;
  function renderAt(time) {
    // A range preview renders a window of the film: page time 0 is film time `offset`.
    requested = Math.max(
      0,
      Math.min(film.duration, (Number(time) || 0) + (film.offset || 0)),
    );
    if (!ready) return;
    const times = sampleTimes(requested);
    const samples = times.length;
    ctx.resetTransform();
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (let i = 0; i < samples; i++) {
      const at = times[i];
      setFrame(at, requested);
      scratch.resetTransform();
      scratch.clearRect(0, 0, layer.width, layer.height);
      scratch.save();
      window.drawFrame(scratch, at, film, view, motion);
      scratch.restore();
      if (film.guides) drawGuides(scratch);
      // Running average in premultiplied alpha; every drawFrame must paint an opaque background
      // (an overlay over external engine frames paints none and always has one sample).
      ctx.globalAlpha = 1 / (i + 1);
      ctx.drawImage(layer, 0, 0);
    }
    ctx.globalAlpha = 1;
  }
  window.addEventListener("hf-seek", (event) => {
    const need = ready ? missingFrames(event.detail.time) : [];
    if (need.length) {
      const done = loadFrames(need).then(() => renderAt(event.detail.time));
      if (event.detail.waitUntil) event.detail.waitUntil(done);
      return;
    }
    try {
      renderAt(event.detail.time);
    } catch (error) {
      // Surface a failed pose to the renderer instead of encoding the last good frame.
      if (event.detail.waitUntil) event.detail.waitUntil(Promise.reject(error));
      else throw error;
    }
  });
  // Text check (render/still): draw the given times on a private canvas and report every
  // fillText/strokeText box in output pixels, so text running off the frame is found by
  // measurement instead of by eye. Never called during capture.
  window.__motionUseTextProbe = async (times) => {
    await window.__hf.buildReady["motion-use-film"];
    const probe = document.createElement("canvas");
    probe.width = canvas.width;
    probe.height = canvas.height;
    const pc = probe.getContext("2d", { willReadFrequently: true });
    // Contrast: the picture under a string's box just before it is drawn, shrunk to 48×12, and its
    // median-luminance pixel against the fill colour (WCAG relative luminance and ratio).
    const tiny = document.createElement("canvas");
    tiny.width = 48;
    tiny.height = 12;
    const tc = tiny.getContext("2d", { willReadFrequently: true });
    const rgbOf = (style) => {
      if (typeof style !== "string") return null;
      const hex = /^#([0-9a-f]{6})$/i.exec(style);
      if (hex) return [0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16));
      const m = /^rgba?\(([^)]+)\)$/.exec(style);
      return m ? m[1].split(",").slice(0, 3).map(Number) : null;
    };
    const lin = (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
    const hexOf = (rgb) => "#" + rgb.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
    const contrastOf = (ctx, box, style, alpha) => {
      const fill = rgbOf(style);
      const x0 = Math.max(0, Math.floor(box.x0)),
        y0 = Math.max(0, Math.floor(box.y0)),
        x1 = Math.min(probe.width, Math.ceil(box.x1)),
        y1 = Math.min(probe.height, Math.ceil(box.y1));
      if (!fill || x1 - x0 < 1 || y1 - y0 < 1) return null;
      tc.clearRect(0, 0, 48, 12);
      tc.drawImage(probe, x0, y0, x1 - x0, y1 - y0, 0, 0, 48, 12);
      const d = tc.getImageData(0, 0, 48, 12).data,
        px = [];
      for (let i = 0; i < d.length; i += 4) if (d[i + 3] >= 128) px.push([d[i], d[i + 1], d[i + 2]]);
      if (!px.length) return null;
      px.sort((a, b) => lum(a) - lum(b));
      const back = px[px.length >> 1],
        // a translucent fill blends with what is under it (the canvas blends in sRGB)
        text = fill.map((v, i) => alpha * v + (1 - alpha) * back[i]);
      const [hi, lo] = [lum(text), lum(back)].sort((a, b) => b - a);
      const size = (parseFloat(/([\d.]+)px/.exec(ctx.font)?.[1]) || 0) * Math.sqrt(Math.abs(box.det)),
        bold = /\bbold/.test(ctx.font) || +(/\b([1-9]00)\b/.exec(ctx.font)?.[1] ?? 400) >= 700;
      return { contrast: +((hi + 0.05) / (lo + 0.05)).toFixed(2), large: size >= 24 || (bold && size >= 18.66), color: hexOf(fill), backdrop: hexOf(back), size: Math.round(size) };
    };
    // Busy backdrop: a title laid over a shot that already has words or hard detail where the title
    // goes (a hook cut whose footage showed "全选。" under the title, issue #131). The picture under a
    // large string just before its first draw, a little wider than the glyphs, shrunk to 64 cells
    // across in grey: the share of neighbouring cells whose brightness differs by more than 40 of 255
    // (edges) and the brightness spread. Large = at least 5% of the frame's short side.
    const grid = document.createElement("canvas");
    grid.width = 64;
    grid.height = 64;
    const gc = grid.getContext("2d", { willReadFrequently: true });
    const busyOf = (box) => {
      const padX = (box.x1 - box.x0) * 0.04,
        padY = (box.y1 - box.y0) * 0.15;
      const x0 = Math.max(0, Math.floor(box.x0 - padX)),
        y0 = Math.max(0, Math.floor(box.y0 - padY)),
        x1 = Math.min(probe.width, Math.ceil(box.x1 + padX)),
        y1 = Math.min(probe.height, Math.ceil(box.y1 + padY));
      if (x1 - x0 < 8 || y1 - y0 < 8) return null;
      const gw = 64,
        gh = Math.max(4, Math.min(64, Math.round((gw * (y1 - y0)) / (x1 - x0))));
      gc.clearRect(0, 0, 64, 64);
      gc.drawImage(probe, x0, y0, x1 - x0, y1 - y0, 0, 0, gw, gh);
      const d = gc.getImageData(0, 0, gw, gh).data,
        Y = new Float32Array(gw * gh);
      let n = 0,
        sum = 0,
        sq = 0;
      for (let i = 0; i < Y.length; i++) {
        // transparent canvas reads as the black the encoder puts under it
        const a = d[i * 4 + 3] / 255;
        Y[i] = a * (0.2126 * d[i * 4] + 0.7152 * d[i * 4 + 1] + 0.0722 * d[i * 4 + 2]);
        sum += Y[i];
        sq += Y[i] * Y[i];
      }
      let edges = 0;
      for (let y = 0; y < gh; y++)
        for (let x = 0; x < gw; x++) {
          const v = Y[y * gw + x];
          if (x + 1 < gw) (n++, Math.abs(v - Y[y * gw + x + 1]) > 40 && edges++);
          if (y + 1 < gh) (n++, Math.abs(v - Y[(y + 1) * gw + x]) > 40 && edges++);
        }
      const mean = sum / Y.length;
      return { edges: +(edges / n).toFixed(3), spread: Math.round(Math.sqrt(Math.max(0, sq / Y.length - mean * mean))) };
    };
    const fontPx = (ctx, T) => (parseFloat(/([\d.]+)px/.exec(ctx.font)?.[1]) || 0) * Math.sqrt(Math.abs(T.a * T.d - T.b * T.c));
    let boxes = [],
      plates = [],
      covers = [],
      order = 0,
      path = null,
      corners = [], // device points of the current path; null once it has a curve
      clip = null, // the clip as a device rectangle; null when its shape is not a rectangle
      clips = [];
    // Effective opacity of a draw: globalAlpha times the alpha of a colour style (gradients and
    // patterns count as opaque). The canvas normalises colours to #rrggbb or rgba(…).
    const styleAlpha = (style) => {
      if (typeof style !== "string") return 1;
      const m = /^rgba\(.*,\s*([\d.]+)\)$/.exec(style);
      return m ? +m[1] : 1;
    };
    const toBox = (T, pts) => {
      const xs = [],
        ys = [];
      for (const [px, py] of pts) {
        xs.push(T.a * px + T.c * py + T.e);
        ys.push(T.b * px + T.d * py + T.f);
      }
      return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
    };
    const record = (draw, styleKey) =>
      function (text, x, y, maxWidth) {
        try {
          const s = String(text);
          if (s.trim() && this.globalAlpha > 0.05 && !this.__motionUseTexture) {
            const m = this.measureText(s);
            let l = x - m.actualBoundingBoxLeft,
              r = x + m.actualBoundingBoxRight;
            if (maxWidth !== undefined && m.width > maxWidth && m.width > 0) {
              const k = maxWidth / m.width;
              l = x + (l - x) * k;
              r = x + (r - x) * k;
            }
            const top = y - m.actualBoundingBoxAscent,
              bottom = y + m.actualBoundingBoxDescent;
            const T = this.getTransform(),
              box = toBox(T, [[l, top], [r, top], [l, bottom], [r, bottom]]),
              alpha = +(this.globalAlpha * styleAlpha(this[styleKey])).toFixed(3);
            // Filled text only: an outline is usually there to lift the text off its background.
            const seen = styleKey === "fillStyle" && alpha >= 0.5 ? contrastOf(this, { ...box, det: T.a * T.d - T.b * T.c }, this[styleKey], alpha) : null;
            // Busy backdrop of a large string, measured once: a halo or shadow pass drawn first is
            // part of the title, so a later draw of the same string in the same place reuses it.
            let busy = null;
            if (alpha >= 0.5 && fontPx(this, T) >= 0.05 * Math.min(probe.width, probe.height)) {
              const same = boxes.find((o) => o.text === s && o.busy && Math.min(o.x1, box.x1) - Math.max(o.x0, box.x0) > 0.8 * Math.min(o.x1 - o.x0, box.x1 - box.x0) && Math.min(o.y1, box.y1) - Math.max(o.y0, box.y0) > 0.8 * Math.min(o.y1 - o.y0, box.y1 - box.y0));
              try {
                busy = same ? same.busy : busyOf(box);
              } catch {}
            }
            const repaintOf = [];
            // Recognize a colour pass only when its glyph positions agree with
            // a substring of an earlier draw in the same canvas text state.
            if (maxWidth === undefined && ["left", "start"].includes(this.textAlign) && this.direction !== "rtl") {
              for (const old of boxes) {
                if (old.font !== this.font || old.baseline !== this.textBaseline || !old.draw || old.draw.y !== y || old.draw.matrix.some((v, i) => v !== [T.a,T.b,T.c,T.d,T.e,T.f][i])) continue;
                for (let index = old.text.indexOf(s); index >= 0; index = old.text.indexOf(s, index + 1)) {
                  const offset = this.measureText(old.text.slice(0, index)).width;
                  if (Math.abs(old.draw.x + offset - x) * Math.hypot(T.a, T.b) <= 1) { repaintOf.push(old.order); break; }
                }
              }
            }
            const cut = clip && (clip.x0 > box.x0 || clip.y0 > box.y0 || clip.x1 < box.x1 || clip.y1 < box.y1);
            boxes.push({ text: s, ...box, alpha, order: order++, repaintOf, ...(cut ? { clip } : {}),
              font: this.font, baseline: this.textBaseline,
              ...((maxWidth === undefined && ["left", "start"].includes(this.textAlign) && this.direction !== "rtl") ? { draw: { x, y, matrix: [T.a,T.b,T.c,T.d,T.e,T.f] } } : {}), ...(seen ?? {}), ...(busy ? { busy } : {}) });
          }
        } catch {}
        return draw.apply(this, arguments);
      };
    pc.fillText = record(CanvasRenderingContext2D.prototype.fillText, "fillStyle");
    pc.strokeText = record(CanvasRenderingContext2D.prototype.strokeText, "strokeStyle");
    // Opaque fills drawn between two strings hide one from the other (a subtitle plate over the
    // picture), so record the bounds of filled rectangles and paths as occluders.
    const P = CanvasRenderingContext2D.prototype;
    const extend = (pts) => {
      const T = pc.getTransform(),
        b = toBox(T, pts);
      if (corners?.length > 8) corners = null;
      corners?.push(...pts.map(([x, y]) => [T.a * x + T.c * y + T.e, T.b * x + T.d * y + T.f]));
      path = path ? { x0: Math.min(path.x0, b.x0), y0: Math.min(path.y0, b.y0), x1: Math.max(path.x1, b.x1), y1: Math.max(path.y1, b.y1) } : b;
    };
    pc.beginPath = function () {
      path = null;
      corners = [];
      return P.beginPath.apply(this, arguments);
    };
    for (const name of ["moveTo", "lineTo"])
      pc[name] = function (x, y) {
        extend([[x, y]]);
        return P[name].apply(this, arguments);
      };
    for (const name of ["rect", "roundRect"])
      pc[name] = function (x, y, w, h) {
        extend([[x, y], [x + w, y], [x, y + h], [x + w, y + h]]);
        return P[name].apply(this, arguments);
      };
    for (const name of ["bezierCurveTo", "quadraticCurveTo", "arcTo", "ellipse"])
      pc[name] = function () {
        corners = null;
        return P[name].apply(this, arguments);
      };
    pc.arc = function (x, y, r) {
      extend([[x - r, y - r], [x + r, y + r]]);
      corners = null;
      return P.arc.apply(this, arguments);
    };
    const plate = (b, ctx) => {
      const a = ctx.globalAlpha * styleAlpha(ctx.fillStyle);
      if (b && a >= 0.85) plates.push({ ...b, order: order++ });
    };
    // What a later draw hides for certain (issue #142: a screen sliding over the last one left its
    // words "colliding" with the new ones). Stricter than a plate: a rectangle inside a rectangular
    // clip, painted normally, and for pictures and gradients only the part that is opaque.
    const meet = (a, b) => ({ x0: Math.max(a.x0, b.x0), y0: Math.max(a.y0, b.y0), x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1) });
    const empty = (b) => b.x1 <= b.x0 || b.y1 <= b.y0;
    const pathRect = () => {
      if (!path || !corners || corners.length < 4 || corners.length > 5) return null;
      const at = (v, e) => Math.abs(v - e) < 0.01;
      const hit = new Set(corners.map(([x, y]) => ((at(x, path.x0) || at(x, path.x1)) && (at(y, path.y0) || at(y, path.y1)) ? `${at(x, path.x0)} ${at(y, path.y0)}` : "off")));
      return hit.size === 4 && !hit.has("off") ? path : null;
    };
    const alphaGrid = document.createElement("canvas");
    alphaGrid.width = alphaGrid.height = 16;
    const ag = alphaGrid.getContext("2d", { willReadFrequently: true });
    // Paint the same draw into 16×16 cells and give up the edges until every cell left is opaque.
    const opaquePart = (T, b, paint) => {
      const kx = 16 / (b.x1 - b.x0),
        ky = 16 / (b.y1 - b.y0);
      ag.setTransform(1, 0, 0, 1, 0, 0);
      ag.clearRect(0, 0, 16, 16);
      ag.setTransform(T.a * kx, 0, 0, T.d * ky, (T.e - b.x0) * kx, (T.f - b.y0) * ky);
      paint(ag);
      const d = ag.getImageData(0, 0, 16, 16).data,
        see = (x, y) => d[(y * 16 + x) * 4 + 3] < 217;
      let [l, t, r, m] = [0, 0, 16, 16];
      while (l < r && t < m) {
        const side = { l: 0, r: 0, t: 0, m: 0 };
        let any = 0;
        for (let y = t; y < m; y++)
          for (let x = l; x < r; x++)
            if (see(x, y)) {
              any++;
              if (x === l) side.l += 1 / (m - t);
              if (x === r - 1) side.r += 1 / (m - t);
              if (y === t) side.t += 1 / (r - l);
              if (y === m - 1) side.m += 1 / (r - l);
            }
        if (!any) return { x0: b.x0 + l / kx, y0: b.y0 + t / ky, x1: b.x0 + r / kx, y1: b.y0 + m / ky };
        const worst = Object.keys(side).sort((p, q) => side[q] - side[p])[0];
        // a hole in the middle: no edge to give up
        if (!side[worst]) return null;
        worst === "l" ? l++ : worst === "r" ? r-- : worst === "t" ? t++ : m--;
      }
      return null;
    };
    const cover = (ctx, b, paint = null) => {
      try {
        if (!b || !clip || !boxes.length || ctx.globalAlpha < 0.85 || ctx.globalCompositeOperation !== "source-over" || (ctx.filter && ctx.filter !== "none")) return;
        const T = ctx.getTransform(),
          frame = { x0: 0, y0: 0, x1: probe.width, y1: probe.height };
        if (Math.abs(T.b) > 1e-6 || Math.abs(T.c) > 1e-6 || empty(b) || empty(meet(b, frame))) return;
        // A cover of a quarter of the frame or more is a new screen: words before and after it are
        // never one line. A smaller one matters only over text already drawn.
        const screen = (b.x1 - b.x0) * (b.y1 - b.y0) >= 0.25 * probe.width * probe.height;
        if (!screen && !boxes.some((o) => !empty(meet(o, b)))) return;
        const solid = paint ? opaquePart(T, b, paint) : b,
          seen = solid && meet(meet(solid, clip), frame);
        if (seen && !empty(seen)) covers.push({ ...seen, order: order++, screen });
      } catch {}
    };
    // A gradient is painted to see where it is opaque; a pattern may be a copy of the frame itself.
    const styled = (ctx, b, paint) => {
      const s = ctx.fillStyle;
      if (typeof s === "string") return styleAlpha(s) >= 0.85 && cover(ctx, b);
      if (paint && s instanceof CanvasGradient) cover(ctx, b, (g) => ((g.fillStyle = s), paint(g)));
    };
    pc.fill = function (rule) {
      plate(path, this);
      if (typeof rule !== "object") styled(this, pathRect());
      return P.fill.apply(this, arguments);
    };
    pc.fillRect = function (x, y, w, h) {
      const b = toBox(this.getTransform(), [[x, y], [x + w, y], [x, y + h], [x + w, y + h]]);
      plate(b, this);
      styled(this, b, (g) => P.fillRect.call(g, x, y, w, h));
      return P.fillRect.apply(this, arguments);
    };
    pc.save = function () {
      clips.push(clip);
      return P.save.apply(this, arguments);
    };
    pc.restore = function () {
      if (clips.length) clip = clips.pop();
      return P.restore.apply(this, arguments);
    };
    pc.clip = function (rule) {
      const r = typeof rule === "object" ? null : pathRect();
      clip = clip && r ? meet(clip, r) : null;
      return P.clip.apply(this, arguments);
    };
    // Canvases holding a copy of the frame (bloom, a grade, a mirror) still show its words, so
    // drawing one back covers nothing. Copies are followed from canvas to canvas.
    const copies = new Set();
    const drawImage = P.drawImage;
    pc.drawImage = function (img, ...a) {
      const flat = !img?.getContext || img.getContext("2d"); // a WebGL canvas may be see-through or a copy
      if (img !== probe && !copies.has(img) && flat) {
        const [x, y, w, h] = a.length === 8 ? a.slice(4) : a.length === 4 ? a : [a[0], a[1], img.naturalWidth || img.videoWidth || img.width, img.naturalHeight || img.videoHeight || img.height];
        cover(this, toBox(this.getTransform(), [[x, y], [x + w, y + h]]), (g) => drawImage.call(g, img, ...a));
      }
      return drawImage.apply(this, arguments);
    };
    const out = [];
    for (const t of times) {
      await loadFrames(missingFrames(t - (film.offset || 0)));
      boxes = [];
      plates = [];
      covers = [];
      clips = [];
      clip = { x0: 0, y0: 0, x1: probe.width, y1: probe.height };
      copies.clear();
      order = 0;
      pc.resetTransform();
      pc.clearRect(0, 0, probe.width, probe.height);
      pc.save();
      setFrame(t);
      P.drawImage = function (img) {
        if (this !== pc && (img === probe || copies.has(img))) copies.add(this.canvas);
        return drawImage.apply(this, arguments);
      };
      try {
        window.drawFrame(pc, t, film, view, motion);
      } finally {
        P.drawImage = drawImage;
      }
      pc.restore();
      out.push({ t, boxes, plates, covers });
    }
    return { width: canvas.width, height: canvas.height, safe: view.safe, vertical: view.vertical, fps: film.fps || 30, samples: out };
  };
  // Flat look (issue #141): a first cut made only of coloured blocks and text was thrown away on
  // sight, and nothing in the report had said so. While the text check draws, note whether anything
  // else is drawn on any canvas: a picture, footage or 3D, a freehand line (12 or more points, or
  // curves beyond a rounded box) or one of the kit's hand-drawn helpers. Circles count as blocks.
  const painted = new WeakSet(); // canvases drawn while watching: what went into them was seen
  const measureText = window.__motionUseTextProbe;
  window.__motionUseTextProbe = async (times) => {
    await window.__hf.buildReady["motion-use-film"];
    const P = CanvasRenderingContext2D.prototype,
      kept = {};
    let pictured = false,
      points = 0,
      curves = 0;
    const watch = (name, see) => {
      const own = (kept[name] = P[name]);
      P[name] = function (...a) {
        if (!pictured) see(this, ...a);
        return own.apply(this, a);
      };
    };
    const source = (ctx, img) => {
      const unseen = img?.getContext && img !== ctx.canvas && !painted.has(img) && !img.__motionUseGround;
      // not a canvas: a picture or a footage frame; a canvas filled earlier, or a WebGL one, may hold anything
      if (!img?.getContext || unseen || !img.getContext("2d")) pictured = true;
      painted.add(ctx.canvas);
    };
    const ink = (ctx, shape) => {
      if (points >= 12 || (curves && curves !== 4) || typeof shape === "object") pictured = true;
      painted.add(ctx.canvas);
    };
    watch("drawImage", source);
    watch("createPattern", source);
    watch("beginPath", () => (points = curves = 0));
    watch("lineTo", () => points++);
    for (const name of ["quadraticCurveTo", "bezierCurveTo"]) watch(name, () => (points++, curves++));
    watch("fill", ink);
    watch("stroke", ink);
    for (const name of ["clearRect", "fillRect", "strokeRect", "fillText", "strokeText"]) watch(name, (ctx) => painted.add(ctx.canvas));
    window.__motionUseByHand = () => (pictured = true);
    try {
      return { ...(await measureText(times)), pictured };
    } finally {
      Object.assign(P, kept);
      delete window.__motionUseByHand;
    }
  };
  window.__hf = window.__hf || {};
  window.__hf.buildReady = window.__hf.buildReady || {};
  window.__hf.buildReady["motion-use-film"] = (async () => {
    await Promise.all([
      document.fonts.load('700 80px "Film Sans"'),
      document.fonts.load('500 30px "Film Mono"'),
    ]);
    if (!document.fonts.check('700 80px "Film Sans"'))
      throw new Error("Film Sans did not load");
    if (typeof window.drawFrame !== "function")
      throw new Error("composition must define window.drawFrame");
    window.filmAssets = {};
    await Promise.all(
      Object.entries(film.assets).map(async ([key, src]) => {
        const image = new Image();
        image.src = src;
        await image.decode();
        window.filmAssets[key] = image;
      }),
    );
    // Declared files (models, environment maps, decoders) as URLs a loader can fetch.
    window.filmFiles = { ...(film.files ?? {}) };
    // Optional setup: a local library can prepare a renderer or geometry once.
    // A WebGL author can draw its offscreen renderer into ctx on each drawFrame.
    if (typeof window.setupFilm === "function")
      await window.setupFilm(film, view, motion);
    ready = true;
    await loadFrames(missingFrames(requested - (film.offset || 0)));
    renderAt(requested - (film.offset || 0));
  })();
})();
