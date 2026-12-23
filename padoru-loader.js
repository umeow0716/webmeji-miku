/*!
 * padoru-loader.js — 只要載入這一個檔案，任何網頁都會換上 Padoru 背景，並在螢幕最底下出現 Padoru 跑馬燈。
 * 由 webmeji-loader.js 改寫，不需要任何 HTML / CSS / config，也不依賴 webmeji。
 * （與 webmeji-loader.js 擇一載入即可，兩者同時存在時只有先載入的會生效）
 *
 * 用法：<script src="https://你的CDN網址/padoru-loader.js"></script>
 *
 * 進階（全部可省略）：
 *   data-count="3"           底部跑馬燈有幾隻，平均分布在軌道上（預設 1）
 *   data-size="140"          Padoru 的高度 px（預設 140）
 *   data-speed="260"         base 速度 px/s（預設 260），💥 的 Padoru 以此為基準隨機
 *   data-snow="24"           雪花片數，0 為關閉（預設 24，窄螢幕會自動減少）
 *   data-padoru-base="https://.../assets/padoru/"  素材的資料夾網址（預設為本 repo 的 assets/padoru/）
 */
(function () {
  'use strict';
  if (window.__webmejiLoader) return;
  window.__webmejiLoader = true;

  var ds = (document.currentScript && document.currentScript.dataset) || {};
  var num = function (v, def) { v = parseFloat(v); return v > 0 ? v : def; };
  var BASE = (ds.padoruBase || 'https://cdn.jsdelivr.net/gh/umeow0716/webmeji-miku@main/assets/padoru/').replace(/\/?$/, '/');
  var SPRITE = BASE + 'padoru.webp';
  var BACKGROUND = BASE + 'padoru-background.webp';

  var settings = {
    count: Math.max(1, Math.round(num(ds.count, 1))),
    size: num(ds.size, 140),        // 高度 px
    speed: num(ds.speed, 260),      // base 速度 px/s
    snow: ds.snow === '0' ? 0 : Math.round(num(ds.snow, 24)),   // 雪花片數
    snowSize: [18, 46],             // 雪花直徑 px（小＝遠、慢、淡；大＝近、快、亮）
    snowSpeed: [26, 62],            // 雪花落下速度 px/s
    track: 1.2,                     // 底部跑馬燈軌道長度 = 視窗寬度的 120%
    speedMin: .6, speedMax: 1.7,    // 💥：base 速度的隨機倍率
    laneGap: .45,                   // 💥：每排間距 = 高度 × 此值（小於 1 即上下重疊）
    perLane: 10,                    // 💥：每排幾隻
    spread: .5,                     // 💥：起點散布在左側螢幕外幾個視窗寬
    jumpChance: .4,                 // 💥：會在途中跳的比例
    maxFlying: 1200                 // 💥：同時存在上限，避免連點卡死
  };
  var WIDTH = settings.size * 375 / 381;   // 素材原始比例 375×381

  var STYLE = [
    'html,body{background:transparent!important}',
    '#pd-bg{position:fixed;inset:0;z-index:-1;pointer-events:none;background:#1b5fb0 url("' + BACKGROUND + '") center/cover no-repeat}',
    '#pd-scene{position:fixed;inset:0;z-index:2147483000;overflow:hidden;pointer-events:none}',
    '#pd-snow{position:fixed;inset:0;z-index:2147482999;overflow:hidden;pointer-events:none}',
    '#pd-snow img{position:absolute;left:0;top:0;max-width:none;margin:0;padding:0;border:0;background:none;box-shadow:none;pointer-events:none;user-select:none;will-change:transform}',
    '#pd-scene .pd-sprite{position:absolute;left:0;top:0;width:' + WIDTH + 'px;height:' + settings.size + 'px;max-width:none;margin:0;padding:0;border:0;background:none;box-shadow:none;pointer-events:none;user-select:none;will-change:transform}'
  ].join('\n');

  var rand = function (a, b) { return a + Math.random() * (b - a); };
  var scene;
  var runners = [];           // 底部跑馬燈（循環）
  var flying = new Set();     // 💥 產生的（跑出右側即移除）

  function sprite() {
    var img = document.createElement('img');
    img.className = 'pd-sprite'; img.alt = '';
    img.draggable = false;
    // 載入失敗就隱藏，不會出現破圖邊框
    img.addEventListener('error', function () { img.style.visibility = 'hidden'; });
    img.src = SPRITE;
    scene.append(img);
    return img;
  }

  function place(el, x, y) { el.style.transform = 'translate3d(' + x + 'px,' + y + 'px,0)'; }

  function initScene() {
    var st = document.createElement('style'); st.id = 'pd-style'; st.textContent = STYLE;
    document.head.appendChild(st);
    var bg = document.createElement('div'); bg.id = 'pd-bg';
    scene = document.createElement('div'); scene.id = 'pd-scene';
    document.body.append(bg, scene);
    for (var i = 0; i < settings.count; i++) runners.push({ el: sprite(), p: i / settings.count });
    initSnow();
    requestAnimationFrame(tick);
  }

  // ═══════════════════════════════════════════════════════════════
  //  ❄ 雪花：六角對稱的向量冰晶，數量少、線條清晰，緩緩飄落並輕輕翻轉
  // ═══════════════════════════════════════════════════════════════
  // 以半徑 100 描述一支臂（其餘五支旋轉複製）
  //   b: 側枝 [離中心距離, 長度]   hex: 六角環半徑   plate: 半透明冰片半徑   tip: 末端裝飾
  // 由簡到繁排列，小雪花只用前面簡單的，線條才不會糊在一起
  var FLAKES = [
    { b: [[52, 30]], hex: [], plate: 0 },
    { b: [[34, 20], [60, 26]], hex: [], plate: 0 },
    { b: [[40, 24], [58, 30], [76, 16]], hex: [22], plate: 22 },
    { b: [[46, 34], [68, 22]], hex: [18, 34], plate: 34, tip: 'dot' },
    { b: [[30, 14], [46, 26], [62, 32], [78, 16]], hex: [16], plate: 16 },
    { b: [[56, 32], [72, 18]], hex: [28, 44], plate: 44, tip: 'gem' }
  ];
  function flakeURL(d, size) {
    var arm = 'M0 0V-94';
    d.b.forEach(function (b) {
      var x = (b[1] * .866).toFixed(1), y = (-b[0] - b[1] / 2).toFixed(1);
      arm += 'M-' + x + ' ' + y + 'L0 ' + -b[0] + 'L' + x + ' ' + y;
    });
    var hex = function (q) {
      var x = (q * .866).toFixed(1), y = q / 2;
      return 'M0 ' + -q + 'L' + x + ' ' + -y + 'V' + y + 'L0 ' + q + 'L-' + x + ' ' + y + 'V' + -y + 'Z';
    };
    var tip = d.tip === 'dot' ? '<circle cy="-97" r="5" fill="#fff"/>'
      : d.tip === 'gem' ? '<path d="M0 -106L7 -95L0 -84L-7 -95Z" fill="#fff"/>' : '';
    var arms = '', rings = d.hex.map(hex).join('');
    for (var i = 0; i < 6; i++) arms += '<g transform="rotate(' + i * 60 + ')"><path d="' + arm + '"/>' + tip + '</g>';
    var w = Math.max(4.5, 1.15 * 230 / size);           // 線寬至少約 1px
    var body = arms + (rings && '<path d="' + rings + '"/>');
    var layer = function (color, width, opacity) {
      return '<g stroke="' + color + '" stroke-width="' + width.toFixed(1) + '" opacity="' + opacity + '">' + body + '</g>';
    };
    // 底層冰藍描邊讓白色雪花在淺色區塊上也看得清楚
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + size + '" height="' + size + '" viewBox="-115 -115 230 230" fill="none" stroke-linecap="round" stroke-linejoin="round">' +
      (d.plate ? '<path d="' + hex(d.plate) + '" fill="#d8f1ff" opacity=".45"/>' : '') +
      layer('#4a9fdc', w * 2, .5) + layer('#fff', w, 1) + '</svg>';
    return 'data:image/svg+xml,' + encodeURIComponent(svg);
  }

  var snow = [];
  function initSnow() {
    var n = Math.round(settings.snow * Math.min(1, Math.max(.4, innerWidth / 1000)));
    if (!n) return;
    var box = document.createElement('div'); box.id = 'pd-snow';
    document.body.append(box);
    for (var i = 0; i < n; i++) {
      var depth = Math.pow(Math.random(), 1.3);         // 0 遠 → 1 近，遠的稍多
      var mix = function (r) { return r[0] + (r[1] - r[0]) * depth; };
      var size = Math.round(mix(settings.snowSize));
      var pool = size < 25 ? [0, 1] : size < 32 ? [1, 2, 3] : [2, 3, 4, 5];
      var img = document.createElement('img');
      img.alt = ''; img.draggable = false;
      img.src = flakeURL(FLAKES[pool[i % pool.length]], size);
      img.style.opacity = (.7 + .3 * depth).toFixed(2);
      box.append(img);
      snow.push({
        el: img, size: size, v: mix(settings.snowSpeed) * rand(.9, 1.1),
        x: (i + Math.random()) / n, p: Math.random(),   // x 分格取樣，避免擠在一起
        sway: rand(14, 40), swayW: rand(.35, .7), phase: rand(0, 6.28),
        spin: rand(8, 22) * (Math.random() < .5 ? -1 : 1),
        tilt: rand(20, 50), tiltW: rand(.4, .9)
      });
    }
  }
  function moveSnow(t, vw, vh) {
    snow.forEach(function (f) {
      var laps = f.p + f.v * t / (vh + f.size * 2), lap = Math.floor(laps);
      var y = (laps - lap) * (vh + f.size * 2) - f.size * 1.5;
      var x = (f.x + lap * .618) % 1 * vw - f.size / 2 + f.sway * Math.sin(f.swayW * t + f.phase);  // 每輪換一個 x
      f.el.style.transform = 'translate3d(' + x.toFixed(2) + 'px,' + y.toFixed(2) + 'px,0) perspective(300px) rotateY(' +
        (f.tilt * Math.sin(f.tiltW * t + f.phase)).toFixed(2) + 'deg) rotate(' + (f.spin * t % 360).toFixed(2) + 'deg)';
    });
  }

  // ═══════════════════════════════════════════════════════════════
  //  💥 Padoru 大遊行
  //  從螢幕左側外湧出、鋪滿整個螢幕高度的 Padoru，速度隨機、可重疊，
  //  部分會在途中跳躍，跑出右側螢幕後直接消失。
  // ═══════════════════════════════════════════════════════════════
  function burst() {
    var now = performance.now(), vw = innerWidth, span = Math.max(0, innerHeight - settings.size);
    var lanes = Math.ceil(span / (settings.size * settings.laneGap)) + 1;
    // 一輪一輪由上到下生成，碰到上限時才不會只剩上半部有 Padoru
    for (var j = 0; j < settings.perLane; j++) {
      for (var i = 0; i < lanes && flying.size < settings.maxFlying; i++) {
        var y = lanes > 1 ? span * i / (lanes - 1) : span;
        y = Math.max(0, Math.min(span, y + rand(-.2, .2) * settings.size));
        var p = {
          el: sprite(), x0: -WIDTH - rand(0, vw * settings.spread), y: y, born: now,
          v: settings.speed * rand(settings.speedMin, settings.speedMax), jump: null
        };
        if (Math.random() < settings.jumpChance) {
          p.jump = {
            at: rand(.1, .7) * vw,                    // 跑到這個 x 開始跳
            hops: 1 + Math.floor(Math.random() * 3),  // 連跳 1~3 下
            time: rand(.4, .65),                      // 每一下的秒數
            height: rand(.5, 1.2) * settings.size
          };
        }
        p.el.style.zIndex = Math.round(y);            // 越下面的越靠前
        place(p.el, p.x0, p.y);
        flying.add(p);
      }
    }
  }

  // 所有位置都是時間 t 的函數，不逐格累加：
  // 分頁在背景時瀏覽器會停掉 rAF，切回來的第一格就會直接在正確位置。
  var origin = performance.now();
  function tick() {
    var now = performance.now(), vw = innerWidth, vh = innerHeight;

    // 軌道置中於視窗，左右各超出 10%；窄螢幕時至少要能把整隻藏到螢幕外
    var travel = Math.max(vw * settings.track, vw + WIDTH * 2) - WIDTH;
    var startX = (vw - travel - WIDTH) / 2;
    var laps = settings.speed * (now - origin) / 1000 / travel;
    runners.forEach(function (r) {                      // 到最右邊直接回到最左邊
      place(r.el, startX + (r.p + laps) % 1 * travel, vh - settings.size);
    });

    moveSnow((now - origin) / 1000, vw, vh);

    flying.forEach(function (p) {
      var x = p.x0 + p.v * (now - p.born) / 1000;
      if (x > vw) { p.el.remove(); flying.delete(p); return; }
      var lift = 0, k = p.jump;
      if (k && x >= k.at) {
        var n = (x - k.at) / p.v / k.time;              // 起跳後經過幾下
        if (n < k.hops) { var u = n % 1; lift = 4 * k.height * u * (1 - u); }   // 拋物線
      }
      place(p.el, x, p.y - lift);
    });
    requestAnimationFrame(tick);
  }

  // 插入 💥：每個 .card-body 內第一個 .ms-1 的前面（同層）
  function addButtons() {
    document.querySelectorAll('.card-body').forEach(function (body) {
      if (body.querySelector('[data-padoru-btn]')) return;       // 已插入過
      var ref = body.querySelector('.ms-1');
      if (!ref || !ref.parentNode) return;
      var ele = document.createElement('div');
      ele.className = 'ms-1 d-flex align-items-center';
      ele.textContent = '\u{1F4A5}';                        // 💥，用 escape 避免網頁沒宣告 charset 時亂碼
      ele.setAttribute('data-padoru-btn', '');
      ele.title = 'Padoru Padoru!';
      ele.style.cursor = 'pointer';
      ele.style.userSelect = 'none';                             // 不可選取
      ele.style.webkitUserSelect = 'none';
      ele.style.webkitTouchCallout = 'none';
      ele.addEventListener('click', function (e) {               // 可點擊
        e.preventDefault(); e.stopPropagation();
        burst();
      });
      ref.parentNode.insertBefore(ele, ref);
    });
  }

  function start() {
    initScene();
    addButtons();
    setInterval(function () {
      document.querySelectorAll('.list-group-item').forEach(function (ele) {
        if (ele.innerText.includes('data-bs-target="#contentModal"')) ele.remove();
      });
      addButtons();                                              // 晚出現的卡片也補上
    }, 200);
  }

  // window.webmejiPadoru.burst() 手動觸發；reset() 清掉畫面上 💥 產生的 Padoru
  window.webmejiPadoru = {
    burst: function () { if (scene) burst(); },
    reset: function () { flying.forEach(function (p) { p.el.remove(); }); flying.clear(); }
  };

  // 等 <body> 存在（載入時機再早也能用）
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
})();
