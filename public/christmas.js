(function () {
  "use strict";

  var now = new Date();
  var inSeason = now.getMonth() === 11 && now.getDate() >= 1 && now.getDate() <= 25;
  var override = null;
  try {
    var q = new URLSearchParams(window.location.search).get("xmas");
    if (q === "1" || q === "on" || q === "true") override = true;
    if (q === "0" || q === "off" || q === "false") override = false;
  } catch (e) {   }
  if (override === null ? !inSeason : !override) return;

  document.documentElement.classList.add("xmas");

  var reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  var BULB_COLORS = ["#ff3350", "#ffcf5c", "#2ee66b", "#ffffff", "#ff8a3d"];

  function svgEl(tag, attrs) {
    var el = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (var k in attrs) el.setAttribute(k, attrs[k]);
    return el;
  }

  var garland = null;
  function buildGarland() {
    var w = window.innerWidth;
    var small = w <= 860;
    var sag = small ? 10 : 15;
    var seg = small ? 130 : 190;
    var bulbGap = small ? 40 : 50;
    var svg = svgEl("svg", { viewBox: "0 0 " + w + " 52", "aria-hidden": "true" });
    var anchors = [];
    for (var x = -seg / 2; x < w + seg; x += seg) anchors.push(x);
    var d = "M " + anchors[0] + " 1";
    for (var i = 1; i < anchors.length; i++) {
      var mid = (anchors[i - 1] + anchors[i]) / 2;
      d += " Q " + mid + " " + (1 + sag * 2) + " " + anchors[i] + " 1";
    }
    svg.appendChild(svgEl("path", { d: d, "class": "pine" }));
    svg.appendChild(svgEl("path", { d: d, "class": "pine2" }));

    anchors.forEach(function (ax) {
      if (ax < 10 || ax > w - 10) return;
      var bow = svgEl("g", { transform: "translate(" + ax + " 4)" });
      bow.appendChild(svgEl("path", { d: "M0 0 L-11 -5 Q-14 3 -11 8 Z", fill: "#d81f36" }));
      bow.appendChild(svgEl("path", { d: "M0 0 L11 -5 Q14 3 11 8 Z", fill: "#d81f36" }));
      bow.appendChild(svgEl("circle", { cx: 0, cy: 1, r: 3.4, fill: "#ffcf5c" }));
      svg.appendChild(bow);
    });

    var n = 0;
    for (var s = 1; s < anchors.length; s++) {
      var x0 = anchors[s - 1], x1 = anchors[s], cx = (x0 + x1) / 2, cy = 1 + sag * 2;
      var steps = Math.max(2, Math.round(seg / bulbGap));
      for (var j = 0; j < steps; j++) {
        var t = (j + 0.5) / steps;
        var px = (1 - t) * (1 - t) * x0 + 2 * (1 - t) * t * cx + t * t * x1;
        if (px < 6 || px > w - 6) continue;
        var py = (1 - t) * (1 - t) * 1 + 2 * (1 - t) * t * cy + t * t * 1;
        var color = BULB_COLORS[n % BULB_COLORS.length];
        var g = svgEl("g", { "class": "bulb" });
        g.style.setProperty("--tw", (2.1 + (n % 5) * 0.45) + "s");
        g.style.setProperty("--td", (-(n % 7) * 0.37) + "s");
        g.appendChild(svgEl("line", { x1: px, y1: py, x2: px, y2: py + 6, "class": "drop" }));
        g.appendChild(svgEl("circle", { cx: px, cy: py + 12, r: 11, fill: color, opacity: 0.20 }));
        g.appendChild(svgEl("circle", { cx: px, cy: py + 12, r: 5, fill: color }));
        g.appendChild(svgEl("circle", { cx: px - 1.6, cy: py + 10.2, r: 1.6, fill: "#ffffff", opacity: 0.9 }));
        svg.appendChild(g);
        n++;
      }
    }
    if (!garland) {
      garland = document.createElement("div");
      garland.className = "xmas-garland";
      garland.setAttribute("aria-hidden", "true");
      document.body.appendChild(garland);
    }
    garland.replaceChildren(svg);
  }

  var snow = null;
  function startSnow() {
    if (snow || reducedMotion.matches) return;
    if (navigator.connection && navigator.connection.saveData) return;
    var canvas = document.createElement("canvas");
    canvas.id = "xmas-snow";
    canvas.setAttribute("aria-hidden", "true");
    document.body.appendChild(canvas);
    snow = { canvas: canvas, ctx: canvas.getContext("2d"), flakes: [], raf: 0, last: 0 };
    sizeSnow();
    snow.raf = requestAnimationFrame(tickSnow);
  }
  function stopSnow() {
    if (!snow) return;
    cancelAnimationFrame(snow.raf);
    snow.canvas.remove();
    snow = null;
  }
  function sizeSnow() {
    if (!snow) return;
    var w = window.innerWidth, h = window.innerHeight;
    snow.canvas.width = w;
    snow.canvas.height = h;
    var cap = w <= 860 ? 48 : 90;
    var count = Math.max(24, Math.min(cap, Math.round((w * h) / 22000)));
    snow.flakes = [];
    for (var i = 0; i < count; i++) {
      snow.flakes.push({
        x: Math.random() * w,
        y: Math.random() * h,
        r: 1.1 + Math.random() * 2.8,
        v: 18 + Math.random() * 38,
        sway: 6 + Math.random() * 16,
        phase: Math.random() * Math.PI * 2,
        alpha: 0.35 + Math.random() * 0.55,
        warm: Math.random() < 0.12
      });
    }
  }
  function tickSnow(ts) {
    if (!snow) return;
    var dt = Math.min(0.05, snow.last ? (ts - snow.last) / 1000 : 0.016);
    snow.last = ts;
    var ctx = snow.ctx, w = snow.canvas.width, h = snow.canvas.height;
    ctx.clearRect(0, 0, w, h);
    for (var i = 0; i < snow.flakes.length; i++) {
      var f = snow.flakes[i];
      f.y += f.v * dt;
      f.phase += dt * 0.9;
      if (f.y > h + 4) { f.y = -4; f.x = Math.random() * w; }
      var x = f.x + Math.sin(f.phase) * f.sway * 0.35;
      ctx.beginPath();
      ctx.arc(x, f.y, f.r, 0, Math.PI * 2);
      ctx.fillStyle = f.warm
        ? "rgba(255,220,160," + f.alpha + ")"
        : "rgba(240,248,255," + f.alpha + ")";
      ctx.fill();
    }
    snow.raf = requestAnimationFrame(tickSnow);
  }

  function starPath(cx, cy, r) {
    var d = "";
    for (var i = 0; i < 10; i++) {
      var ang = -Math.PI / 2 + i * Math.PI / 5;
      var rad = i % 2 === 0 ? r : r * 0.45;
      d += (i === 0 ? "M" : "L") + (cx + rad * Math.cos(ang)).toFixed(1) + " " +
           (cy + rad * Math.sin(ang)).toFixed(1);
    }
    return d + "Z";
  }

  function buildBigTree() {
    var hero = document.querySelector(".hero");
    if (!hero) return;
    var svg = svgEl("svg", { viewBox: "0 0 360 560", "class": "xmas-bigtree", "aria-hidden": "true" });
    var defs = svgEl("defs", {});
    defs.innerHTML =
      '<linearGradient id="xmasPine" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0" stop-color="#17a34e"/><stop offset="1" stop-color="#065c2b"/></linearGradient>' +
      '<radialGradient id="xmasBaubleR" cx=".35" cy=".3" r=".9">' +
      '<stop offset="0" stop-color="#ffb3bc"/><stop offset=".45" stop-color="#e82640"/>' +
      '<stop offset="1" stop-color="#8f1224"/></radialGradient>' +
      '<radialGradient id="xmasBaubleG" cx=".35" cy=".3" r=".9">' +
      '<stop offset="0" stop-color="#fff3c4"/><stop offset=".45" stop-color="#ffcf5c"/>' +
      '<stop offset="1" stop-color="#c47f08"/></radialGradient>';
    svg.appendChild(defs);

    svg.appendChild(svgEl("rect", { x: 168, y: 492, width: 24, height: 34, rx: 4, fill: "#7a4a1e" }));
    svg.appendChild(svgEl("path", { d: "M138 524 H222 L212 556 H148 Z", fill: "#a31630" }));
    svg.appendChild(svgEl("rect", { x: 134, y: 516, width: 92, height: 12, rx: 5, fill: "#ffcf5c" }));

    var tiers = [
      [180, 58, 74, 150], [180, 128, 104, 232], [180, 208, 134, 322],
      [180, 296, 158, 414], [180, 386, 176, 504]
    ];
    tiers.forEach(function (t) {
      var cx = t[0], top = t[1], half = t[2], bot = t[3];
      var d = "M" + cx + " " + top +
        " Q" + (cx + half * 0.45) + " " + (top + (bot - top) * 0.55) + " " + (cx + half) + " " + bot +
        " Q" + (cx + half * 0.62) + " " + (bot - 16) + " " + (cx + half * 0.34) + " " + bot +
        " Q" + cx + " " + (bot - 18) + " " + (cx - half * 0.34) + " " + bot +
        " Q" + (cx - half * 0.62) + " " + (bot - 16) + " " + (cx - half) + " " + bot +
        " Q" + (cx - half * 0.45) + " " + (top + (bot - top) * 0.55) + " " + cx + " " + top + "Z";
      svg.appendChild(svgEl("path", { d: d, fill: "url(#xmasPine)", stroke: "rgba(125,255,176,.35)", "stroke-width": 1.5 }));

      svg.appendChild(svgEl("path", {
        d: "M" + (cx - half * 0.34) + " " + (top + (bot - top) * 0.34) +
           " Q" + cx + " " + (top - 4) + " " + (cx + half * 0.34) + " " + (top + (bot - top) * 0.34) +
           " Q" + cx + " " + (top + (bot - top) * 0.20) + " " + (cx - half * 0.34) + " " + (top + (bot - top) * 0.34) + "Z",
        fill: "rgba(244,250,255,.85)"
      }));
    });

    [[118, 168, 242, 168, 206], [88, 258, 272, 258, 302], [58, 356, 302, 356, 404], [34, 452, 326, 452, 502]]
      .forEach(function (g) {
        svg.appendChild(svgEl("path", {
          d: "M" + g[0] + " " + g[1] + " Q180 " + g[4] + " " + g[2] + " " + g[3],
          fill: "none", stroke: "#ffcf5c", "stroke-width": 3.4, "stroke-linecap": "round", opacity: 0.9
        }));
      });

    var baubles = [
      [180, 118, 9, "R"], [148, 176, 8, "G"], [214, 182, 8, "R"], [180, 214, 9, "G"],
      [118, 262, 9, "R"], [180, 282, 10, "R"], [244, 266, 9, "G"], [148, 330, 9, "G"],
      [216, 334, 9, "R"], [92, 368, 10, "G"], [180, 384, 11, "R"], [270, 372, 10, "R"],
      [128, 436, 10, "R"], [232, 440, 10, "G"], [180, 468, 11, "G"], [66, 470, 9, "R"], [296, 474, 9, "G"]
    ];
    baubles.forEach(function (b) {
      svg.appendChild(svgEl("circle", { cx: b[0], cy: b[1], r: b[2], fill: "url(#xmasBauble" + b[3] + ")" }));
      svg.appendChild(svgEl("circle", { cx: b[0] - b[2] * 0.32, cy: b[1] - b[2] * 0.36, r: b[2] * 0.26, fill: "#fff", opacity: 0.85 }));
    });

    var n = 0;
    for (var i = 0; i < 46; i++) {
      var y = 92 + (i * 37) % 396;
      var spread = 26 + (y - 70) * 0.30;
      var x = 180 + Math.sin(i * 2.399) * spread;
      var c = BULB_COLORS[i % BULB_COLORS.length];
      var g = svgEl("g", { "class": "light" });
      g.style.setProperty("--tw", (1.6 + (i % 5) * 0.4) + "s");
      g.style.setProperty("--td", (-(i % 7) * 0.3) + "s");
      g.appendChild(svgEl("circle", { cx: x.toFixed(1), cy: y, r: 7.5, fill: c, opacity: 0.22 }));
      g.appendChild(svgEl("circle", { cx: x.toFixed(1), cy: y, r: 3, fill: c }));
      svg.appendChild(g);
      n++;
    }

    [[132, 300], [238, 398]].forEach(function (p) {
      var cane = svgEl("g", { transform: "translate(" + p[0] + " " + p[1] + ") rotate(12)" });
      cane.appendChild(svgEl("path", {
        d: "M0 34 V6 a9 9 0 0 1 18 0", fill: "none", stroke: "#fff",
        "stroke-width": 8, "stroke-linecap": "round"
      }));
      cane.appendChild(svgEl("path", {
        d: "M0 34 V6 a9 9 0 0 1 18 0", fill: "none", stroke: "#d81f36",
        "stroke-width": 8, "stroke-linecap": "round", "stroke-dasharray": "7 9"
      }));
      svg.appendChild(cane);
    });

    svg.appendChild(svgEl("path", {
      d: starPath(180, 40, 30), fill: "#ffcf5c", stroke: "#fff3c4",
      "stroke-width": 2, "stroke-linejoin": "round"
    }));
    hero.appendChild(svg);
  }

  function hollySvg() {
    var svg = svgEl("svg", { viewBox: "0 0 48 36", "class": "holly", "aria-hidden": "true" });
    svg.appendChild(svgEl("path", { d: "M24 18 Q6 2 2 14 Q12 16 10 24 Q20 24 24 18Z", fill: "#0e7a3d" }));
    svg.appendChild(svgEl("path", { d: "M24 18 Q42 2 46 14 Q36 16 38 24 Q28 24 24 18Z", fill: "#12a150" }));
    [[19, 22], [29, 22], [24, 28]].forEach(function (b) {
      svg.appendChild(svgEl("circle", { cx: b[0], cy: b[1], r: 5.4, fill: "url(#xmasBaubleR)" }));
      svg.appendChild(svgEl("circle", { cx: b[0] - 1.7, cy: b[1] - 1.9, r: 1.5, fill: "#fff", opacity: 0.9 }));
    });
    return svg;
  }

  function santaHat() {
    var svg = svgEl("svg", { viewBox: "0 0 60 48", "class": "xmas-hat", "aria-hidden": "true" });
    svg.appendChild(svgEl("path", {
      d: "M6 40 Q10 12 34 6 Q52 2 54 14 Q55 22 46 24 Q40 26 40 34 L42 40 Z", fill: "#d81f36"
    }));
    svg.appendChild(svgEl("rect", { x: 3, y: 37, width: 44, height: 10, rx: 5, fill: "#f4faff" }));
    svg.appendChild(svgEl("circle", { cx: 53, cy: 15, r: 7, fill: "#f4faff" }));
    return svg;
  }

  function buildScene() {

    var ground = document.createElement("div");
    ground.className = "xmas-ground";
    ground.setAttribute("aria-hidden", "true");
    var g = svgEl("svg", { viewBox: "0 0 1440 90", preserveAspectRatio: "none", "aria-hidden": "true" });
    g.appendChild(svgEl("path", {
      d: "M0 58 Q180 22 380 46 Q560 68 760 44 Q980 18 1160 42 Q1320 62 1440 40 L1440 90 L0 90Z",
      fill: "rgba(226,240,255,.92)"
    }));
    g.appendChild(svgEl("path", {
      d: "M0 76 Q240 48 520 66 Q820 84 1080 62 Q1280 48 1440 64 L1440 90 L0 90Z",
      fill: "#f4faff"
    }));
    ground.appendChild(g);
    document.body.appendChild(ground);

    var sm = svgEl("svg", { viewBox: "0 0 120 150", "class": "xmas-snowman", "aria-hidden": "true" });
    sm.appendChild(svgEl("ellipse", { cx: 60, cy: 142, rx: 42, ry: 7, fill: "rgba(10,30,60,.25)" }));
    sm.appendChild(svgEl("circle", { cx: 60, cy: 112, r: 34, fill: "#f4faff" }));
    sm.appendChild(svgEl("circle", { cx: 60, cy: 62, r: 24, fill: "#ffffff" }));
    sm.appendChild(svgEl("path", { d: "M30 78 Q60 92 90 78 L92 92 Q60 104 28 92Z", fill: "#d81f36" }));
    sm.appendChild(svgEl("rect", { x: 76, y: 86, width: 13, height: 34, rx: 5, fill: "#d81f36", transform: "rotate(8 82 90)" }));
    sm.appendChild(svgEl("path", { d: "M38 44 Q44 18 72 14 Q92 12 90 26 Q80 30 80 40 L82 46 L36 46Z", fill: "#d81f36" }));
    sm.appendChild(svgEl("rect", { x: 34, y: 42, width: 52, height: 11, rx: 5.5, fill: "#f4faff" }));
    sm.appendChild(svgEl("circle", { cx: 91, cy: 24, r: 8, fill: "#f4faff" }));
    sm.appendChild(svgEl("circle", { cx: 52, cy: 60, r: 3, fill: "#14213a" }));
    sm.appendChild(svgEl("circle", { cx: 68, cy: 60, r: 3, fill: "#14213a" }));
    sm.appendChild(svgEl("path", { d: "M60 64 L82 69 L60 72Z", fill: "#ff8a3d" }));
    [[50, 74], [60, 77], [70, 74]].forEach(function (p) {
      sm.appendChild(svgEl("circle", { cx: p[0], cy: p[1], r: 2, fill: "#14213a" }));
    });
    [[60, 104], [60, 118], [60, 132]].forEach(function (p) {
      sm.appendChild(svgEl("circle", { cx: p[0], cy: p[1], r: 3.4, fill: "#14213a" }));
    });
    sm.appendChild(svgEl("path", { d: "M34 96 L8 72 M18 80 L10 62", stroke: "#7a4a1e", "stroke-width": 4, "stroke-linecap": "round", fill: "none" }));
    sm.appendChild(svgEl("path", { d: "M86 96 L112 74 M102 82 L112 64", stroke: "#7a4a1e", "stroke-width": 4, "stroke-linecap": "round", fill: "none" }));
    document.body.appendChild(sm);

    var pr = svgEl("svg", { viewBox: "0 0 170 110", "class": "xmas-presents", "aria-hidden": "true" });
    function present(x, y, w, h, box, ribbon) {
      var grp = svgEl("g", {});
      grp.appendChild(svgEl("rect", { x: x, y: y, width: w, height: h, rx: 4, fill: box }));
      grp.appendChild(svgEl("rect", { x: x - 3, y: y - 9, width: w + 6, height: 12, rx: 4, fill: box }));
      grp.appendChild(svgEl("rect", { x: x + w / 2 - 5, y: y - 9, width: 10, height: h + 9, fill: ribbon }));
      grp.appendChild(svgEl("path", {
        d: "M" + (x + w / 2) + " " + (y - 9) + " q-16 -16 -22 -6 q-5 9 22 6 q27 3 22 -6 q-6 -10 -22 6Z",
        fill: ribbon
      }));
      return grp;
    }
    pr.appendChild(present(8, 58, 62, 46, "#0e7a3d", "#ffcf5c"));
    pr.appendChild(present(78, 44, 76, 60, "#d81f36", "#ffffff"));
    pr.appendChild(present(52, 14, 48, 34, "#ffcf5c", "#d81f36"));
    document.body.appendChild(pr);
  }

  function buildBannerAndHats() {
    var copy = document.querySelector(".hero-copy");
    var h1 = copy && copy.querySelector("h1");
    if (copy && h1) {
      var banner = document.createElement("div");
      banner.className = "xmas-banner";
      banner.setAttribute("aria-hidden", "true");
      banner.appendChild(hollySvg());
      var word = document.createElement("span");
      word.className = "word";
      word.textContent = "Merry Christmas!";
      banner.appendChild(word);
      banner.appendChild(hollySvg());
      copy.insertBefore(banner, h1);
    }
    var orb = document.querySelector(".orb");
    if (orb) orb.appendChild(santaHat());
    var logo = document.querySelector(".brand .logo");
    if (logo) logo.appendChild(santaHat());
  }

  function buildDecor() {
    buildBigTree();
    buildScene();
    buildBannerAndHats();
    var glow = document.createElement("div");
    glow.className = "xmas-glow";
    glow.setAttribute("aria-hidden", "true");
    document.body.appendChild(glow);

    var dial = document.querySelector(".dial");
    if (dial) {
      var star = svgEl("svg", { viewBox: "0 0 24 24", "class": "xmas-star", "aria-hidden": "true" });
      star.appendChild(svgEl("path", {
        d: "M12 1.8l3.1 6.9 7.5.8-5.6 5.1 1.6 7.4L12 18.2l-6.6 3.8 1.6-7.4-5.6-5.1 7.5-.8z",
        fill: "#ffcf7d", stroke: "rgba(255,255,255,.65)", "stroke-width": "0.7",
        "stroke-linejoin": "round"
      }));
      dial.appendChild(star);
    }

    var meta = document.querySelector(".hero-meta");
    if (meta) {
      var chip = document.createElement("span");
      chip.className = "xmas-chip";

      chip.textContent = "✦ MERRY CHRISTMAS";
      meta.appendChild(chip);
    }

    var rail = document.querySelector(".rail");
    var lang = rail && rail.querySelector(".lang");
    if (rail && lang) {
      var tree = svgEl("svg", {
        viewBox: "0 0 36 46", width: "34", height: "44",
        "class": "xmas-tree", "aria-hidden": "true"
      });
      tree.appendChild(svgEl("path", {
        d: "M18 2.5l1.7 3.6 3.9.4-2.9 2.7.8 3.8L18 11.1l-3.5 1.9.8-3.8-2.9-2.7 3.9-.4z",
        fill: "#ffcf7d"
      }));
      tree.appendChild(svgEl("path", { d: "M18 12 L25 21 H11 Z", "class": "tier" }));
      tree.appendChild(svgEl("path", { d: "M18 18 L28 29 H8 Z", "class": "tier" }));
      tree.appendChild(svgEl("path", { d: "M18 24 L31 37 H5 Z", "class": "tier" }));
      tree.appendChild(svgEl("line", { x1: 18, y1: 37, x2: 18, y2: 43, "class": "trunk" }));
      [[18, 17.5, "#ff6b7a"], [14.5, 26, "#ffcf7d"], [21.5, 26, "#ff6b7a"],
       [11, 34, "#ffcf7d"], [18, 33, "#5fe3a1"], [25, 34, "#ff6b7a"]
      ].forEach(function (dot) {
        tree.appendChild(svgEl("circle", { cx: dot[0], cy: dot[1], r: 1.7, fill: dot[2] }));
      });
      rail.insertBefore(tree, lang);
    }
  }

  function init() {
    buildDecor();
    buildGarland();
    startSnow();

    var resizeTimer = 0, lastW = window.innerWidth;
    window.addEventListener("resize", function () {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () {
        if (Math.abs(window.innerWidth - lastW) > 40) {
          lastW = window.innerWidth;
          buildGarland();
        }
        sizeSnow();
      }, 200);
    });
    document.addEventListener("visibilitychange", function () {
      if (!snow) return;
      if (document.hidden) {
        cancelAnimationFrame(snow.raf);
        snow.last = 0;
      } else {
        snow.raf = requestAnimationFrame(tickSnow);
      }
    });
    var onMotionChange = function () {
      if (reducedMotion.matches) stopSnow(); else startSnow();
    };
    if (reducedMotion.addEventListener) reducedMotion.addEventListener("change", onMotionChange);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
