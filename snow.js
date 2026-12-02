/* Nieve sutil MAFIA: copos de cristal en canvas liviano, sin librerías ni imágenes.
   Parte tras cargar la página y se apaga sola en equipos lentos o con "reducir movimiento". */
(function () {
  try {
    var d = document, w = window, n = navigator, c = n.connection || {};
    if (w.MAFIA_SNOW === false) return;
    if (w.matchMedia && w.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (c.saveData || /(^|-)2g$/.test(c.effectiveType || "")) return;
    var low = (n.deviceMemory && n.deviceMemory <= 2) || (n.hardwareConcurrency && n.hardwareConcurrency <= 2);
    var cv, g, W, H, dpr, flakes = [], sprites = [], raf = 0, last = 0, rt = 0;

    /* Dibuja un copo de 6 puntas una sola vez; después solo se copia (barato). */
    function sprite(kind) {
      var S = 64, o = d.createElement("canvas"); o.width = o.height = S;
      var k = o.getContext("2d"), m = S / 2;
      k.translate(m, m); k.strokeStyle = "#fff"; k.lineCap = "round";
      k.shadowColor = "rgba(255,255,255,.9)"; k.shadowBlur = 3;
      k.lineWidth = kind ? 5.2 : 4.8;
      for (var i = 0; i < 6; i++) {
        k.save(); k.rotate(i * Math.PI / 3);
        k.beginPath(); k.moveTo(0, 0); k.lineTo(0, -(m - 6)); k.stroke();
        k.lineWidth = kind ? 3.8 : 3.6;
        var y = kind ? [-0.52, -0.78] : [-0.6], b = kind ? 0.2 : 0.26;
        for (var j = 0; j < y.length; j++) {
          var yy = y[j] * (m - 6);
          k.beginPath(); k.moveTo(0, yy); k.lineTo(-(m - 6) * b, yy - (m - 6) * b * 0.9);
          k.moveTo(0, yy); k.lineTo((m - 6) * b, yy - (m - 6) * b * 0.9); k.stroke();
        }
        k.restore(); k.lineWidth = kind ? 5.2 : 4.8;
      }
      k.beginPath(); k.arc(0, 0, 5, 0, 6.2832); k.fillStyle = "#fff"; k.fill();
      return o;
    }
    function size() {
      dpr = low ? 1 : Math.min(w.devicePixelRatio || 1, 1.5);
      W = w.innerWidth; H = w.innerHeight;
      cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      var want = Math.max(7, Math.min(24, Math.round(W * H / 36000)));
      if (low) want = Math.round(want / 2);
      while (flakes.length < want) flakes.push(mk(true));
      flakes.length = want;
    }
    function mk(anywhere) {
      var big = Math.random(), sz = 16 + big * big * 16;   /* 12 a 26 px: casi todos medianos, pocos grandes */
      return { x: Math.random() * W, y: anywhere ? Math.random() * H : -20, z: sz,
               v: 16 + sz * 2.2 + Math.random() * 10, s: 8 + Math.random() * 14,
               p: Math.random() * 6.28, r: Math.random() * 6.28, w: (Math.random() - 0.5) * 0.9,
               a: 0.62 + Math.min(sz, 24) * 0.012, t: Math.random() < 0.5 ? 1 : 0 };
    }
    function tick(t) {
      raf = w.requestAnimationFrame(tick);
      if (t - last < 33) return;                          /* ~30 fps: suficiente y liviano */
      var dt = Math.min((t - last) / 1000, 0.1); last = t;
      g.clearRect(0, 0, W, H);
      for (var i = 0; i < flakes.length; i++) {
        var f = flakes[i];
        f.y += f.v * dt; f.p += dt * 0.8; f.r += f.w * dt;
        if (f.y > H + 20) { flakes[i] = f = mk(false); f.x = Math.random() * W; continue; }
        g.save(); g.globalAlpha = f.a;
        g.translate(f.x + Math.sin(f.p) * f.s, f.y); g.rotate(f.r);
        g.drawImage(sprites[f.t], -f.z / 2, -f.z / 2, f.z, f.z);
        g.restore();
      }
    }
    function run() { if (!raf && !d.hidden) { last = 0; raf = w.requestAnimationFrame(tick); } }
    function stop() { if (raf) { w.cancelAnimationFrame(raf); raf = 0; } }

    function start() {
      cv = d.createElement("canvas");
      cv.setAttribute("aria-hidden", "true");
      cv.style.cssText = "position:fixed;left:0;top:0;width:100%;height:100%;pointer-events:none;z-index:2147483000;opacity:0;transition:opacity 2.5s ease";
      g = cv.getContext("2d"); if (!g) return;
      sprites = [sprite(0), sprite(1)];
      d.body.appendChild(cv); size();
      w.addEventListener("resize", function () { w.clearTimeout(rt); rt = w.setTimeout(size, 200); });
      d.addEventListener("visibilitychange", function () { d.hidden ? stop() : run(); });
      var off = false; try { off = w.localStorage.getItem("mafia_snow_off") === "1"; } catch (e) {}
      function apply() {
        if (off) { cv.style.opacity = "0"; stop(); } else { run(); w.requestAnimationFrame(function () { cv.style.opacity = "1"; }); }
        sw.setAttribute("aria-checked", off ? "false" : "true"); sw.className = "mf-snow-sw" + (off ? "" : " on");
      }
      var st = d.createElement("style");
      st.textContent = ".mf-snow-sw{position:fixed;top:12px;left:12px;z-index:2147483001;display:flex;align-items:center;gap:7px;height:30px;padding:0 9px 0 8px;border-radius:999px;border:1px solid rgba(255,255,255,.28);background:rgba(12,10,9,.55);color:#fff;cursor:pointer;-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px);font:0/0 sans-serif}.mf-snow-sw svg{width:14px;height:14px;opacity:.9}.mf-snow-sw i{position:relative;width:26px;height:14px;border-radius:999px;background:rgba(255,255,255,.28);transition:background .2s}.mf-snow-sw i::after{content:'';position:absolute;top:2px;left:2px;width:10px;height:10px;border-radius:50%;background:#fff;transition:transform .2s}.mf-snow-sw.on i{background:#C8102E}.mf-snow-sw.on i::after{transform:translateX(12px)}";
      d.head.appendChild(st);
      var sw = d.createElement("button");
      sw.type = "button"; sw.setAttribute("role", "switch"); sw.setAttribute("aria-label", "Nieve");
      sw.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 2v20M3.3 7l17.4 10M3.3 17L20.7 7M9 4l3 2 3-2M9 20l3-2 3 2"/></svg><i></i>';
      sw.addEventListener("click", function () { off = !off; try { w.localStorage.setItem("mafia_snow_off", off ? "1" : "0"); } catch (e) {} apply(); });
      d.body.appendChild(sw); apply();
    }
    function later() { (w.requestIdleCallback ? w.requestIdleCallback(start, { timeout: 4000 }) : w.setTimeout(start, 2000)); }
    d.readyState === "complete" ? later() : w.addEventListener("load", later);
  } catch (e) {}
})();
