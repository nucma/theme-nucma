/* 晚安月亮：按日期画真实月相，后台可指定 8 相。生成到 templates/assets/js/goodnight-moon-phase.js。 */
(function () {
  var SYNODIC = 29.530588853;
  var EPOCH = Date.UTC(2000, 0, 6, 18, 14); // 2000-01-06 18:14 UTC 新月
  var KEYS = ["new", "waxing-crescent", "first-quarter", "waxing-gibbous",
    "full", "waning-gibbous", "last-quarter", "waning-crescent"];
  var FIXED = {
    "new": { k: 0, waxing: true },
    "waxing-crescent": { k: 0.25, waxing: true },
    "first-quarter": { k: 0.5, waxing: true },
    "waxing-gibbous": { k: 0.75, waxing: true },
    "full": { k: 1, waxing: true },
    "waning-gibbous": { k: 0.75, waxing: false },
    "last-quarter": { k: 0.5, waxing: false },
    "waning-crescent": { k: 0.25, waxing: false }
  };

  function info(date) {
    var days = (date.getTime() - EPOCH) / 86400000;
    var age = ((days % SYNODIC) + SYNODIC) % SYNODIC;
    return {
      age: age,
      k: (1 - Math.cos(2 * Math.PI * age / SYNODIC)) / 2,
      waxing: age < SYNODIC / 2,
      key: KEYS[Math.floor(age / SYNODIC * 8 + 0.5) % 8]
    };
  }

  /* 亮面路径：外弧沿亮侧，内弧是晨昏线。k 为受照比例，waxing 表示亮面在右。 */
  function path(cx, cy, r, k, waxing) {
    if (k <= 0.001) return "";
    if (k >= 0.999) {
      return "M " + cx + " " + (cy - r) +
        " A " + r + " " + r + " 0 1 1 " + cx + " " + (cy + r) +
        " A " + r + " " + r + " 0 1 1 " + cx + " " + (cy - r) + " Z";
    }
    var rx = r * Math.abs(1 - 2 * k);
    var outer = waxing ? 1 : 0;
    var inner = waxing ? (k < 0.5 ? 0 : 1) : (k < 0.5 ? 1 : 0);
    return "M " + cx + " " + (cy - r) +
      " A " + r + " " + r + " 0 0 " + outer + " " + cx + " " + (cy + r) +
      " A " + rx + " " + r + " 0 0 " + inner + " " + cx + " " + (cy - r) + " Z";
  }

  function apply(root) {
    var configured = root.getAttribute("data-moon-phase") || "auto";
    var fixed = FIXED[configured];
    var state = fixed ? {
      k: fixed.k, waxing: fixed.waxing, key: configured
    } : info(new Date());
    var key = state.key || "new";
    var geom = (root.getAttribute("data-moon-geometry") || "64,64,58").split(",").map(Number);
    var d = path(geom[0], geom[1], geom[2], state.k, state.waxing);
    var svg = root.querySelector("[data-moon-phase-svg]") ||
      (root.tagName && root.tagName.toLowerCase() === "svg" ? root : root.querySelector("svg"));
    if (svg) {
      /* 亮面与纹理裁剪必须同一条路径：clip 留空会让月坑纹理永远不显示，月面成纯色盘。 */
      Array.prototype.forEach.call(svg.querySelectorAll("[data-moon-lit],[data-moon-lit-clip]"), function (el) {
        el.setAttribute("d", d);
      });
    }
    root.setAttribute("data-phase-key", key);
    root.setAttribute("data-phase-label", key);
    root.setAttribute("data-moon-illumination", String(Math.round(state.k * 100)));
  }

  function init() {
    Array.prototype.forEach.call(document.querySelectorAll("[data-moon-phase]"), apply);
  }

  window.gnMoonPhase = {
    info: info,
    path: path,
    keys: KEYS,
    apply: apply
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
