/* ============================================================
   طبقة الترابيزات — منيو الطبلية
   - رقم الترابيزة من ?t=N
   - شريط «إنت قاعد على ترابيزة N»
   - طلب داخل المحل: سلة خاصة بالترابيزة (مفيش توصيل ولا حد أدنى)
   - الطلب بيوصل لوحة المطبخ (ntfy) والعميل بيتابع حالته
   ============================================================ */
(function () {
  "use strict";

  var CFG = {
    // قناة الطلبات (المنيو بيبعت عليها، ولوحة المطبخ بتقرا منها وتكتب حالات)
    bus: "https://ntfy.hostux.net/tablia-tbl-4k7q2m9x",
    tables: 12,
    maxTables: 20,
    phone: "201010564810",
    cartKey: "tabliya.cart.v2",
    pollMs: 10000,
    banner: "🧪 نسخة تجريبية — منيو الطبلية (طلب تجريبي، مش محل حقيقي)"
  };

  var K_TABLE = "tbl.table.v1";
  var K_ORDER = "tbl.order.v1";

  var table = null;
  var pendingAnchor = null;
  var pollTimer = null;

  /* ---------- أدوات ---------- */
  function $(s, r) { return (r || document).querySelector(s); }
  function el(tag, cls, html) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (html != null) n.innerHTML = html;
    return n;
  }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function money(n) { return (Math.round(n * 100) / 100).toString(); }
  function readStore(k) { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch (e) { return null; } }
  function writeStore(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function isValidTable(n) { return typeof n === "number" && isFinite(n) && n >= 1 && n <= CFG.maxTables; }

  function tableFromUrl() {
    try {
      var p = new URLSearchParams(location.search);
      var raw = p.get("t") || p.get("table");
      if (!raw) {
        var m = /(?:^|[#&/])t(?:able)?[=/](\d{1,2})/.exec(location.hash || "");
        if (m) raw = m[1];
      }
      if (!raw) return null;
      var n = parseInt(String(raw).replace(/[^\d]/g, ""), 10);
      return isValidTable(n) ? n : null;
    } catch (e) { return null; }
  }

  /* ---------- السلة (نفس مفتاح الموقع) ---------- */
  function getCart() {
    var c = readStore(CFG.cartKey);
    return Array.isArray(c) ? c : [];
  }
  function setCart(c) {
    writeStore(CFG.cartKey, c);
    var qty = c.reduce(function (s, it) { return s + (it.qty || 0); }, 0);
    var badge = $(".tb-nav__cart");
    if (badge) badge.textContent = "طلبك (" + qty + ")";
    try {
      window.dispatchEvent(new StorageEvent("storage", { key: CFG.cartKey, newValue: JSON.stringify(c) }));
    } catch (e) {}
  }
  function cartTotal(c) {
    return c.reduce(function (s, it) { return s + (it.unit || 0) * (it.qty || 0); }, 0);
  }

  /* ---------- بوابة المطبخ (قناة أحداث) ---------- */
  function publish(payload) {
    var body = JSON.stringify(payload);
    return fetch(CFG.bus, { method: "POST", body: body, keepalive: true, mode: "cors" })
      .then(function (r) { return r.ok; })
      .catch(function () {
        try { return navigator.sendBeacon(CFG.bus, new Blob([body], { type: "text/plain;charset=utf-8" })); }
        catch (e) { return false; }
      });
  }
  function fetchEvents() {
    return fetch(CFG.bus + "/json?poll=1&since=12h", { mode: "cors", cache: "no-store" })
      .then(function (r) { return r.ok ? r.text() : ""; })
      .then(function (txt) {
        var out = [];
        (txt || "").split("\n").forEach(function (line) {
          if (!line.trim()) return;
          var ev;
          try { ev = JSON.parse(line); } catch (e) { return; }
          if (ev.event !== "message" || !ev.message) return;
          var d;
          try { d = JSON.parse(ev.message); } catch (e) { return; }
          d._t = ev.time * 1000;
          out.push(d);
        });
        return out;
      })
      .catch(function () { return []; });
  }
  function sendOrderEvent(payload) {
    return publish(payload).then(function (ok) {
      if (ok) return true;
      return new Promise(function (res) { setTimeout(res, 600); }).then(function () { return publish(payload); });
    });
  }

  function newOrderId() {
    return "TB-" + Date.now().toString(36).slice(-5).toUpperCase() + Math.random().toString(36).slice(2, 4).toUpperCase();
  }

  /* ---------- الشريط ---------- */
  var bar = null;
  function renderBar() {
    if (!bar) {
      bar = el("div", "tbl-bar");
      document.body.insertBefore(bar, document.body.firstChild);
    }
    if (table) {
      bar.setAttribute("data-state", "known");
      bar.innerHTML =
        '<div class="tbl-bar__icon">🪑</div>' +
        '<div class="tbl-bar__txt"><strong>إنت قاعد على ترابيزة ' + table + "</strong>" +
        "<span>طلبك هيوصل للمطبخ مربوط بالترابيزة دي</span></div>" +
        '<button type="button" class="tbl-bar__btn">تغيير</button>';
    } else {
      bar.setAttribute("data-state", "unknown");
      bar.innerHTML =
        '<div class="tbl-bar__icon">🪑</div>' +
        '<div class="tbl-bar__txt"><strong>اختار ترابيزتك</strong>' +
        "<span>عشان طلبك يوصل للمطبخ على الترابيزة الصح</span></div>" +
        '<button type="button" class="tbl-bar__btn">اختار</button>';
    }
    $(".tbl-bar__btn", bar).addEventListener("click", openPicker);
  }

  /* ---------- اختيار الترابيزة ---------- */
  var picker = null;
  function openPicker() {
    if (picker) return;
    picker = el("div", "tbl-picker");
    var nums = "";
    for (var i = 1; i <= Math.min(CFG.tables, CFG.maxTables); i++) {
      nums += '<button type="button" class="tbl-picker__t" data-n="' + i + '" aria-pressed="' +
        (table === i ? "true" : "false") + '"><b>' + i + "</b><small>ترابيزة</small></button>";
    }
    picker.innerHTML =
      '<div class="tbl-picker__card" role="dialog" aria-label="اختار ترابيزتك">' +
      '<div class="tbl-picker__head"><h2>إنت قاعد على ترابيزة رقم كام؟</h2>' +
      '<button type="button" class="tbl-picker__x" aria-label="إغلاق">✕</button></div>' +
      '<p class="tbl-picker__hint">اختار الرقم المكتوب على الترابيزة، وهنربط طلبك بيها تلقائي.</p>' +
      '<div class="tbl-picker__grid">' + nums + "</div></div>";
    document.body.appendChild(picker);
    $(".tbl-picker__x", picker).addEventListener("click", closePicker);
    picker.addEventListener("click", function (e) { if (e.target === picker) closePicker(); });
    Array.prototype.forEach.call(picker.querySelectorAll(".tbl-picker__t"), function (b) {
      b.addEventListener("click", function () {
        setTable(parseInt(b.getAttribute("data-n"), 10));
        closePicker();
        if (pendingAnchor) { var a = pendingAnchor; pendingAnchor = null; a.setAttribute("data-tbl-ok", "1"); a.click(); }
      });
    });
  }
  function closePicker() {
    if (picker && picker.parentNode) picker.parentNode.removeChild(picker);
    picker = null;
  }
  function setTable(n) {
    table = n;
    writeStore(K_TABLE, { n: n, at: Date.now() });
    renderBar();
    try {
      var u = new URL(location.href);
      u.searchParams.set("t", String(n));
      history.replaceState(null, "", u.toString());
    } catch (e) {}
  }

  /* ---------- طلب الترابيزة ---------- */
  var sheet = null;
  var notes = "";

  function orderText(cart, n, note) {
    var lines = [CFG.banner];
    if (n) lines.push("🪑 ترابيزة " + n + " — الطلب جاي من QR الترابيزة");
    lines.push("");
    lines.push("أهلًا الطبلية 👋");
    lines.push("عايز أطلب:");
    cart.forEach(function (it) {
      lines.push((it.qty || 1) + " × " + it.name + (it.unit != null ? " — " + money(it.unit * (it.qty || 1)) : ""));
    });
    lines.push("الإجمالي: " + money(cartTotal(cart)) + " ج.م");
    if (n) lines.push("أكل في المحل — ترابيزة " + n + " (الدفع في الكاشير)");
    if (note) lines.push("ملاحظات: " + note);
    return lines.join("\n");
  }

  function renderSheet() {
    if (!sheet) return;
    var cart = getCart();
    var card = $(".tbl-sheet__card", sheet);
    if (!cart.length) {
      card.innerHTML =
        '<div class="tbl-sheet__head"><h2>طلبك</h2><button type="button" class="tbl-sheet__x" aria-label="إغلاق">✕</button></div>' +
        '<div class="tbl-sheet__empty"><span>🍽️</span>طلبك فاضي لسه.<br>اختار من المنيو الأول وبعدين ارجع هنا.</div>' +
        '<div class="tbl-sheet__foot"><button type="button" class="tbl-btn tbl-btn--ghost" data-close="1">اختار من المنيو</button></div>';
      bindSheet();
      return;
    }
    var items = cart
      .map(function (it, i) {
        return (
          '<div class="tbl-li"><div class="tbl-li__n"><strong>' + esc(it.name) + "</strong>" +
          "<span>" + money((it.unit || 0) * (it.qty || 0)) + " ج.م</span></div>" +
          '<div class="tbl-qty"><button type="button" data-i="' + i + '" data-d="-1" aria-label="أقل">−</button>' +
          "<span>" + (it.qty || 1) + "</span>" +
          '<button type="button" data-i="' + i + '" data-d="1" aria-label="أكتر">+</button></div></div>'
        );
      })
      .join("");
    card.innerHTML =
      '<div class="tbl-sheet__head"><h2>طلبك' + (table ? " · ترابيزة " + table : "") + "</h2>" +
      '<button type="button" class="tbl-sheet__x" aria-label="إغلاق">✕</button></div>' +
      '<p class="tbl-sheet__note">إنت قاعد في المحل — مفيش توصيل ولا حد أدنى. الدفع في الكاشير.</p>' +
      '<div class="tbl-sheet__items">' + items + "</div>" +
      '<label class="tbl-field"><span>ملاحظات (اختياري)</span>' +
      '<input id="tbl-notes" placeholder="مثلًا: من غير شطة" value="' + esc(notes) + '"></label>' +
      '<div class="tbl-sum"><span>الإجمالي</span><strong>' + money(cartTotal(cart)) + " ج.م</strong></div>" +
      '<div class="tbl-sheet__foot"><button type="button" class="tbl-btn tbl-btn--go" data-send="1">ابعت الطلب للمطبخ</button>' +
      '<button type="button" class="tbl-btn tbl-btn--ghost" data-close="1">زوّد من المنيو</button></div>' +
      '<p class="tbl-sheet__fine">الطلب بيوصل للمطبخ مربوط بترابيزة ' + (table || "—") + "، والكاشير بيأكده.</p>";
    bindSheet();
  }

  function bindSheet() {
    if (!sheet) return;
    Array.prototype.forEach.call(sheet.querySelectorAll("[data-close]"), function (b) {
      b.addEventListener("click", closeSheet);
    });
    var x = $(".tbl-sheet__x", sheet);
    if (x) x.addEventListener("click", closeSheet);
    Array.prototype.forEach.call(sheet.querySelectorAll(".tbl-qty button"), function (b) {
      b.addEventListener("click", function () {
        var cart = getCart();
        var i = parseInt(b.getAttribute("data-i"), 10);
        var d = parseInt(b.getAttribute("data-d"), 10);
        if (!cart[i]) return;
        cart[i].qty = Math.max(0, (cart[i].qty || 1) + d);
        if (cart[i].qty === 0) cart.splice(i, 1);
        setCart(cart);
        var inp = $("#tbl-notes", sheet);
        if (inp) notes = inp.value;
        renderSheet();
      });
    });
    var send = $("[data-send]", sheet);
    if (send) send.addEventListener("click", sendOrder);
  }

  function openSheet() {
    if (!sheet) {
      sheet = el("div", "tbl-sheet");
      sheet.innerHTML = '<div class="tbl-sheet__card"></div>';
      document.body.appendChild(sheet);
      sheet.addEventListener("click", function (e) { if (e.target === sheet) closeSheet(); });
    }
    notes = "";
    renderSheet();
  }
  function closeSheet() {
    if (sheet && sheet.parentNode) sheet.parentNode.removeChild(sheet);
    sheet = null;
  }

  function sendOrder() {
    var cart = getCart();
    if (!cart.length) return;
    var inp = $("#tbl-notes", sheet);
    var note = inp ? inp.value.trim() : "";
    var id = newOrderId();
    var text = orderText(cart, table, note);
    var payload = {
      v: 1, type: "order", id: id, table: table, ts: Date.now(), status: "new",
      items: cart.map(function (it) { return { qty: it.qty || 1, name: it.name, price: (it.unit || 0) * (it.qty || 1) }; }),
      total: cartTotal(cart), note: note, text: text
    };
    sendOrderEvent(payload);
    writeStore(K_ORDER, { id: id, table: table, status: "new", at: Date.now() });
    setCart([]);
    showTracker(id, table, "new");
    startPolling();

    // شاشة نجاح جوه الشيت
    var card = $(".tbl-sheet__card", sheet);
    card.innerHTML =
      '<div class="tbl-done"><div class="tbl-done__ic">' +
      '<svg viewBox="0 0 24 24" width="46" height="46" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="#2f6b4f"/><path d="M7 12.4l3.2 3.2L17 9" fill="none" stroke="#fffdf8" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
      "</div>" +
      "<h2>طلبك وصل المطبخ</h2>" +
      '<p class="tbl-done__id">رقم الطلب <b>' + id + "</b>" + (table ? " · ترابيزة " + table : "") + "</p>" +
      '<p class="tbl-done__note">هنأكده ونبدأ نحضّره على طول. تقدر تتابع الحالة من الشريط اللي تحت.</p>' +
      '<button type="button" class="tbl-btn tbl-btn--go" data-close="1">تمام</button>' +
      '<a class="tbl-btn tbl-btn--wa" target="_blank" rel="noopener" href="https://wa.me/' + CFG.phone +
      "?text=" + encodeURIComponent(text) + '">ابعته كمان على واتساب</a></div>';
    bindSheet();
  }

  /* ---------- متابعة الحالة ---------- */
  var STATUS_TXT = {
    new: "وصل للمطبخ — مستني تأكيد",
    confirmed: "المطبخ أكّد طلبك",
    cooking: "طلبك بيتحضّر دلوقتي",
    done: "طلبك جاهز — بالهنا والشفا",
    rejected: "المطبخ رفض الطلب — كلّمنا على واتساب"
  };
  var tracker = null;
  function showTracker(id, tbl, status) {
    if (!tracker) {
      tracker = el("div", "tbl-track");
      document.body.appendChild(tracker);
      document.body.classList.add("has-tbl-track");
    }
    tracker.setAttribute("data-status", status || "new");
    tracker.innerHTML =
      '<span class="tbl-track__dot"></span>' +
      '<div class="tbl-track__txt"><b>طلبك ' + id + (tbl ? " · ترابيزة " + tbl : "") + "</b>" +
      "<span>" + (STATUS_TXT[status] || STATUS_TXT.new) + "</span></div>" +
      '<button type="button" class="tbl-track__x" aria-label="إغلاق">✕</button>';
    $(".tbl-track__x", tracker).addEventListener("click", function () {
      tracker.parentNode.removeChild(tracker);
      tracker = null;
      document.body.classList.remove("has-tbl-track");
    });
  }
  function startPolling() {
    if (pollTimer) return;
    pollTimer = setInterval(function () {
      var saved = readStore(K_ORDER);
      if (!saved || !saved.id) { clearInterval(pollTimer); pollTimer = null; return; }
      fetchEvents().then(function (evs) {
        var latest = null;
        evs.forEach(function (e) { if (e.type === "status" && e.id === saved.id) latest = e.status; });
        if (latest && latest !== saved.status) {
          saved.status = latest;
          writeStore(K_ORDER, saved);
          showTracker(saved.id, saved.table, latest);
        }
      });
    }, CFG.pollMs);
  }

  /* ---------- لينكات واتساب المباشرة ---------- */
  function captureDirect(anchor) {
    var href = anchor.getAttribute("href") || "";
    if (href.indexOf("wa.me") === -1) return true;
    if (!table) return true; // من غير ترابيزة: سيبه زي ما هو
    if (anchor.getAttribute("data-tbl-ok")) return true;
    var u; try { u = new URL(href); } catch (e) { return true; }
    var text = u.searchParams.get("text") || "";
    if (!text || text.indexOf("🪑 ترابيزة") !== -1) return true;
    var lines = text.split("\n");
    var marker = "🪑 ترابيزة " + table + " — الطلب جاي من QR الترابيزة";
    if (lines.length && /نسخة تجريبية/.test(lines[0])) lines.splice(1, 0, marker);
    else lines.unshift(marker, "");
    u.searchParams.set("text", lines.join("\n"));
    anchor.setAttribute("href", u.toString());
    return true;
  }

  /* ---------- التشغيل ---------- */
  function boot() {
    var fromUrl = tableFromUrl();
    if (fromUrl) { table = fromUrl; writeStore(K_TABLE, { n: fromUrl, at: Date.now() }); }
    else { var s = readStore(K_TABLE); if (s && isValidTable(s.n)) table = s.n; }

    renderBar();

    var last = readStore(K_ORDER);
    if (last && last.id && Date.now() - last.at < 6 * 3600 * 1000) {
      showTracker(last.id, last.table, last.status || "new");
      startPolling();
    }

    // زرار السلة: لو في ترابيزة، افتح شيت الترابيزة بدل شيت التوصيل
    document.addEventListener("click", function (e) {
      var cartBtn = e.target.closest ? e.target.closest(".tb-nav__cart") : null;
      if (cartBtn && table) {
        e.preventDefault();
        e.stopPropagation();
        openSheet();
        return;
      }
      var a = e.target.closest ? e.target.closest('a[href*="wa.me"]') : null;
      if (a) captureDirect(a);
    }, true);

    // شبكة أمان: لو شيت التوصيل فتح بأي طريقة تانية وطلبنا داخل المحل
    var dlg = document.querySelector("dialog.tb-sheet");
    if (dlg) {
      new MutationObserver(function () {
        if (dlg.open && table && !sheet) {
          dlg.close();
          openSheet();
        }
      }).observe(dlg, { attributes: true, attributeFilter: ["open"] });
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
