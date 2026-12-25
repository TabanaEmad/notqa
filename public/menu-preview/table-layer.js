/* ============================================================
   طبقة الطلب — منيو لقمة
   ثلاث مسارات: ترابيزة (QR) / توصيل للمنزل / استلام من الفرع
   + متابعة الطلب للعميل (رقم طلب + لينك ?order=)
   ============================================================ */
(function () {
  "use strict";

  var T = window.TBL || {};
  var CFG = {
    tables: T.tables || 12,
    phone: T.phone || "201093960624",
    bus: T.bus || "https://ntfy.hostux.net/tablia-tbl-4k7q2m9x",
    busTest: T.busTest || "https://ntfy.hostux.net/tablia-test-only-7k2",
    cartKey: T.cartKey || "almenu.preview.cart",
    brand: T.brand || "لقمة",
    pollMs: 8000
  };

  var K_TABLE = "tbl.preview.table";
  var K_ORDER = "tbl.preview.order";
  var K_MODE = "tbl.preview.mode";

  var SLOTS = [20, 40, 60];              // دقايق الاستلام من الفرع
  var BRANCH = "الفرع الرئيسي";

  CFG.bus = pickBus(CFG.bus, CFG.busTest);
  var K_BILL = "tbl.preview.bill";
  var K_HIST = "tbl.preview.history";

  function billId() {
    var b = null;
    try { b = sessionStorage.getItem(K_BILL); } catch (e) {}
    if (!b) {
      b = "BL-" + Date.now().toString(36).slice(-4).toUpperCase() + Math.random().toString(36).slice(2, 4).toUpperCase();
      try { sessionStorage.setItem(K_BILL, b); } catch (e) {}
    }
    return b;
  }
  function readHistory() {
    try { var h = JSON.parse(localStorage.getItem(K_HIST) || "[]"); return Array.isArray(h) ? h : []; } catch (e) { return []; }
  }
  function recordHistory(p) {
    try {
      var h = readHistory();
      var bill = null;
      for (var i = 0; i < h.length; i++) if (h[i].id === p.billId) { bill = h[i]; break; }
      var line = {
        orderId: p.id, ts: p.ts, mode: p.mode, table: p.table, total: p.total,
        items: p.items, slot: p.slot, etaAt: p.etaAt, status: "new",
        customer: p.customer || null
      };
      if (!bill) {
        bill = { id: p.billId, ts: p.ts, mode: p.mode, table: p.table, orders: [], closed: false, customer: p.customer || null };
        h.unshift(bill);
      }
      bill.orders.push(line);
      bill.total = bill.orders.reduce(function (a, o) { return a + (o.total || 0); }, 0);
      localStorage.setItem(K_HIST, JSON.stringify(h.slice(0, 30)));
    } catch (e) {}
  }
  function updateHistoryStatus(orderId, status) {
    try {
      var h = readHistory(); var changed = false;
      h.forEach(function (b) {
        b.orders.forEach(function (o) { if (o.orderId === orderId) { o.status = status; changed = true; } });
      });
      if (changed) localStorage.setItem(K_HIST, JSON.stringify(h));
    } catch (e) {}
  }

  var table = null;
  var mode = null;        // 'table' | 'delivery' | 'pickup'
  var tableAsked = false;
  var pollTimer = null;

  var STATUS_TXT = {
    new: "المطبخ استلم الطلب",
    cooking: "بيتجهّز دلوقتي",
    ready: "جاهز",
    out: "خارج للتوصيل",
    done: "تم التسليم",
    rejected: "المطبخ رفض الطلب — كلّمنا على واتساب"
  };


  // ?env=test يودّي القناة لقناة الاختبار (عشان لوحة المطعم تفضل نضيفة)
  function pickBus(def, test) {
    try {
      var q = new URLSearchParams(location.search).get("env");
      if (q) sessionStorage.setItem("tbl.preview.env", q);
      var env = sessionStorage.getItem("tbl.preview.env");
      return env === "test" && test ? test : def;
    } catch (e) { return def; }
  }

  /* ---------- أدوات ---------- */
  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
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
  function ssGet(k) { try { return JSON.parse(sessionStorage.getItem(k) || "null"); } catch (e) { return null; } }
  function ssSet(k, v) { try { sessionStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function ssDel(k) { try { sessionStorage.removeItem(k); } catch (e) {} }
  function hhmm(ts) {
    try {
      return new Date(ts).toLocaleTimeString("ar-EG-u-nu-latn", { hour: "2-digit", minute: "2-digit" });
    } catch (e) { return ""; }
  }

  /* ---------- السلة (مع احتياطي في الذاكرة) ---------- */
  var memCart = null, storageBroken = false;
  function ctxKey() {
    if (mode === "table" && table) return "tbl.preview.cart.table" + table;
    if (mode === "pickup") return "tbl.preview.cart.pickup";
    if (mode === "delivery") return "tbl.preview.cart.delivery";
    return "tbl.preview.cart.generic";
  }
  // نقل السلة بين مسار ومسار: القديمة تتحفظ، والجديدة تتحمّل
  function swapCart(fromKey, toKey) {
    try {
      var cur = localStorage.getItem(CFG.cartKey) || "[]";
      localStorage.setItem(fromKey, cur);
      var next = localStorage.getItem(toKey);
      localStorage.setItem(CFG.cartKey, next || "[]");
    } catch (e) {}
  }
  function getCart() {
    if (memCart) return memCart.slice();
    try {
      var c = JSON.parse(localStorage.getItem(CFG.cartKey) || "null");
      return Array.isArray(c) ? c : [];
    } catch (e) { return []; }
  }
  function setCart(c) {
    if (storageBroken) memCart = c.slice();
    try { localStorage.setItem(CFG.cartKey, JSON.stringify(c)); }
    catch (e) { memCart = c.slice(); storageBroken = true; }
    var qty = c.reduce(function (s, it) { return s + (it.qty || 0); }, 0);
    var badge = $(".tb-nav__cart");
    if (badge) badge.textContent = "طلبك (" + qty + ")";
    try { window.dispatchEvent(new StorageEvent("storage", { key: CFG.cartKey, newValue: JSON.stringify(c) })); } catch (e) {}
  }
  function cartTotal(c) { return c.reduce(function (s, it) { return s + (it.unit || 0) * (it.qty || 0); }, 0); }

  /* ---------- قناة المطبخ ---------- */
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
          var ev; try { ev = JSON.parse(line); } catch (e) { return; }
          if (ev.event !== "message" || !ev.message) return;
          var d; try { d = JSON.parse(ev.message); } catch (e) { return; }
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
      return new Promise(function (r) { setTimeout(r, 600); }).then(function () { return publish(payload); });
    });
  }
  function confirmOrder(id, tries) {
    tries = tries || 0;
    return fetchEvents().then(function (evs) {
      if (evs.some(function (e) { return e.type === "order" && e.id === id; })) return true;
      if (tries >= 2) return false;
      return new Promise(function (r) { setTimeout(r, 900); }).then(function () { return confirmOrder(id, tries + 1); });
    });
  }
  function newOrderId() {
    return "TB-" + Date.now().toString(36).slice(-5).toUpperCase() + Math.random().toString(36).slice(2, 4).toUpperCase();
  }
  // معرّف ثابت لنفس السلة: لو اتبعت مرتين (دوسة مزدوجة أو رجوع) اللوحة تعتبره نفس الأوردر
  var inFlight = false;
  function cartSignature(cart, kind, extra) {
    var sig = cart.map(function (it) { return (it.key || it.name) + "x" + (it.qty || 1); }).join("|");
    return kind + "#" + (extra || "") + "#" + sig + "#" + cartTotal(cart);
  }
  function stableOrderId(sig) {
    var saved = ssGet("tbl.preview.pending");
    if (saved && saved.sig === sig && saved.id) return saved.id;
    var id = newOrderId();
    ssSet("tbl.preview.pending", { sig: sig, id: id });
    return id;
  }
  function clearPending() { ssDel("tbl.preview.pending"); }

  /* ---------- الوضع ---------- */
  function setMode(m, keepCart) {
    var oldKey = ctxKey();
    var oldMode = mode;
    if (m && oldMode && m !== oldMode) {
      try { sessionStorage.removeItem(K_BILL); } catch (e) {}   // مسار جديد = فاتورة جديدة
    }
    mode = m;
    try { if (m) sessionStorage.setItem(K_MODE, m); else sessionStorage.removeItem(K_MODE); } catch (e) {}
    if (m !== "table") { table = null; ssDel(K_TABLE); }
    var newKey = ctxKey();
    if (!keepCart && newKey !== oldKey) {
      var has = false;
      try {
        has = (JSON.parse(localStorage.getItem(CFG.cartKey) || "[]") || []).length > 0 ||
              (JSON.parse(localStorage.getItem(newKey) || "[]") || []).length > 0;
      } catch (e) {}
      swapCart(oldKey, newKey);
      if (has) { location.reload(); return; }
    }
    renderBar();
    renderPill();
  }
  function getMode() { try { return sessionStorage.getItem(K_MODE) || null; } catch (e) { return mode; } }

  /* ---------- اختيار المسار (أول شاشة) ---------- */
  var chooser = null;
  function openChooser() {
    if (chooser) return;
    chooser = el("div", "tbl-choose");
    chooser.innerHTML =
      '<div class="tbl-choose__card" role="dialog" aria-label="إزاي تحب تطلب؟">' +
      '<div class="tbl-choose__head"><h2>إزاي تحب تطلب؟</h2>' +
      '<button type="button" class="tbl-sheet__x" aria-label="إغلاق">✕</button></div>' +
      '<button type="button" class="tbl-opt" data-m="table"><span class="tbl-opt__ic">🪑</span>' +
      "<span><b>أنا على ترابيزة</b><small>امسح كود الترابيزة أو اختار رقمها</small></span></button>" +
      '<button type="button" class="tbl-opt" data-m="delivery"><span class="tbl-opt__ic">' + '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M3 7h5l2 8h6l3-6h2" fill="none" stroke="#7a2a1d" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><circle cx="7" cy="17.5" r="2" fill="none" stroke="#7a2a1d" stroke-width="1.8"/><circle cx="17" cy="17.5" r="2" fill="none" stroke="#7a2a1d" stroke-width="1.8"/></svg>' + '</span>' +
      "<span><b>توصيل للمنزل</b><small>الطلب يوصلك على العنوان · رسوم التوصيل تظهر في السلة</small></span></button>" +
      '<button type="button" class="tbl-opt" data-m="pickup"><span class="tbl-opt__ic">🛍️</span>' +
      "<span><b>استلام من الفرع</b><small>تجهّزه وتستلمه من " + BRANCH + " · الدفع في الفرع</small></span></button>" +
      "</div>";
    document.body.appendChild(chooser);
    $(".tbl-sheet__x", chooser).addEventListener("click", closeChooser);
    chooser.addEventListener("click", function (e) { if (e.target === chooser) closeChooser(); });
    $$("[data-m]", chooser).forEach(function (b) {
      b.addEventListener("click", function () {
        var m = b.getAttribute("data-m");
        closeChooser();
        if (m === "table") { tableAsked = true; openPicker(); return; }
        setMode(m);
        var cart = getCart();
        if (cart.length) openCartSheet();
      });
    });
  }
  function closeChooser() {
    if (chooser && chooser.parentNode) chooser.parentNode.removeChild(chooser);
    chooser = null;
  }

  /* ---------- الشريط ---------- */
  var bar = null;
  function removeBar() {
    if (bar && bar.parentNode) bar.parentNode.removeChild(bar);
    bar = null;
  }
  function modeLabel() {
    if (mode === "pickup") return { t: "استلام من " + BRANCH, s: "طلبك هيتجهّز وتستلمه من الفرع" };
    if (mode === "delivery") return { t: "توصيل للمنزل", s: "طلبك هيوصلك على العنوان" };
    return null;
  }
  function renderBar() {
    var ml = table ? null : modeLabel();
    if (!table && !ml && !tableAsked) { removeBar(); return; }
    if (!bar) {
      bar = el("div", "tbl-bar");
      document.body.insertBefore(bar, document.body.firstChild);
      bar.style.cursor = "pointer";
      bar.setAttribute("role", "button");
      bar.setAttribute("tabindex", "0");
      bar.addEventListener("click", function () { if (table) openPicker(); else openChooser(); });
      bar.addEventListener("keydown", function (e) {
        if (e.key === "Enter" || e.key === " ") { if (table) openPicker(); else openChooser(); }
      });
    }
    if (table) {
      bar.setAttribute("data-state", "known");
      bar.innerHTML =
        '<div class="tbl-bar__icon">🪑</div>' +
        '<div class="tbl-bar__txt"><strong>إنت قاعد على ترابيزة ' + table + "</strong>" +
        "<span>طلبك هيوصل للمطبخ مربوط بالترابيزة دي</span></div>" +
        '<button type="button" class="tbl-bar__btn">تغيير</button>';
    } else if (ml) {
      bar.setAttribute("data-state", "known");
      bar.innerHTML =
        '<div class="tbl-bar__icon">' + (mode === "pickup" ? "🛍️" : '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M3 7h5l2 8h6l3-6h2" fill="none" stroke="#7a2a1d" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><circle cx="7" cy="17.5" r="2" fill="none" stroke="#7a2a1d" stroke-width="1.8"/><circle cx="17" cy="17.5" r="2" fill="none" stroke="#7a2a1d" stroke-width="1.8"/></svg>') + "</div>" +
        '<div class="tbl-bar__txt"><strong>' + ml.t + "</strong><span>" + ml.s + "</span></div>" +
        '<button type="button" class="tbl-bar__btn">تغيير</button>';
    } else {
      bar.setAttribute("data-state", "unknown");
      bar.innerHTML =
        '<div class="tbl-bar__icon">🍽️</div>' +
        '<div class="tbl-bar__txt"><strong>اختار ترابيزتك</strong>' +
        "<span>عشان طلبك يوصل للمطبخ على الترابيزة الصح</span></div>" +
        '<button type="button" class="tbl-bar__btn">اختار</button>';
    }
  }

  /* ---------- زرار «طلب في المحل» ---------- */
  var pill = null;
  function renderPill() {
    if (table || mode) {
      if (pill && pill.parentNode) pill.parentNode.removeChild(pill);
      pill = null;
      return;
    }
    if (pill) return;
    pill = el("button", "tbl-pill", "🍽️ طلب في المحل");
    pill.type = "button";
    pill.addEventListener("click", function () { tableAsked = true; openPicker(); });
    document.body.appendChild(pill);
  }

  /* ---------- اختيار الترابيزة ---------- */
  var picker = null;
  function openPicker() {
    if (picker) return;
    picker = el("div", "tbl-picker");
    var nums = "";
    for (var i = 1; i <= CFG.tables; i++) {
      nums += '<button type="button" class="tbl-picker__t" data-n="' + i + '" aria-pressed="' +
        (table === i ? "true" : "false") + '"><b>' + i + "</b><small>ترابيزة</small></button>";
    }
    picker.innerHTML =
      '<div class="tbl-picker__card" role="dialog" aria-label="اختار ترابيزتك">' +
      '<div class="tbl-picker__head"><h2>إنت قاعد على ترابيزة رقم كام؟</h2>' +
      '<button type="button" class="tbl-picker__x" aria-label="إغلاق">✕</button></div>' +
      '<p class="tbl-picker__hint">اختار الرقم المكتوب على الترابيزة، وهنربط طلبك بيها تلقائي.</p>' +
      '<div class="tbl-picker__grid">' + nums + "</div>" +
      '<button type="button" class="tbl-picker__clear" data-clear="1">مش على ترابيزة — رجّعني لاختيار طريقة الطلب</button>' +
      "</div>";
    document.body.appendChild(picker);
    $(".tbl-picker__x", picker).addEventListener("click", closePicker);
    $("[data-clear]", picker).addEventListener("click", function () { clearTable(); closePicker(); openChooser(); });
    picker.addEventListener("click", function (e) { if (e.target === picker) closePicker(); });
    $$(".tbl-picker__t", picker).forEach(function (b) {
      b.addEventListener("click", function () {
        setTable(parseInt(b.getAttribute("data-n"), 10));
        closePicker();
      });
    });
  }
  function closePicker() {
    if (picker && picker.parentNode) picker.parentNode.removeChild(picker);
    picker = null;
  }
  function clearTable() {
    table = null;
    tableAsked = false;
    ssDel(K_TABLE);
    ssDel(K_ORDER);
    removeTracker();
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
    try {
      var u = new URL(location.href);
      u.searchParams.delete("t");
      u.searchParams.delete("table");
      history.replaceState(null, "", u.toString());
    } catch (e) {}
    renderBar();
    renderPill();
  }
  function setTable(n) {
    var oldKey = ctxKey();
    if (table !== n) { ssDel(K_ORDER); removeTracker(); if (pollTimer) { clearInterval(pollTimer); pollTimer = null; } }
    table = n;
    tableAsked = true;
    mode = "table";
    try { sessionStorage.setItem(K_MODE, "table"); } catch (e) {}
    ssSet(K_TABLE, n);
    var newKey = ctxKey();
    if (newKey !== oldKey) {
      var has = false;
      try {
        has = (JSON.parse(localStorage.getItem(CFG.cartKey) || "[]") || []).length > 0 ||
              (JSON.parse(localStorage.getItem(newKey) || "[]") || []).length > 0;
      } catch (e) {}
      swapCart(oldKey, newKey);
      if (has) {
        try {
          var u0 = new URL(location.href);
          u0.searchParams.set("t", String(n));
          location.replace(u0.toString());
        } catch (e) {}
        return;
      }
    }
    renderBar();
    renderPill();
    try {
      var u = new URL(location.href);
      u.searchParams.set("t", String(n));
      history.replaceState(null, "", u.toString());
    } catch (e) {}
  }

  /* ---------- شيت الطلب (ترابيزة / استلام) ---------- */
  var sheet = null;
  var notes = "";
  var pickupName = "", pickupPhone = "";

  function orderText(kind, cart, n, note, extra) {
    var lines = ["أهلًا " + CFG.brand + " 👋"];
    if (kind === "table") lines.push("🪑 ترابيزة " + n + " — الطلب جاي من QR الترابيزة");
    if (kind === "pickup") lines.push("🛍️ استلام من " + BRANCH + (extra && extra.slot ? " — بعد " + extra.slot + " دقيقة" : ""));
    lines.push("عايز أطلب:");
    cart.forEach(function (it) {
      lines.push((it.qty || 1) + " × " + it.name + (it.unit != null ? " — " + money(it.unit * (it.qty || 1)) : ""));
    });
    lines.push("الإجمالي: " + money(cartTotal(cart)) + " ج.م");
    if (kind === "table") lines.push("أكل في المحل — ترابيزة " + n + " (الدفع في الكاشير)");
    if (kind === "pickup") lines.push("الدفع في الفرع");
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
    var items = cart.map(function (it, i) {
      return '<div class="tbl-li"><div class="tbl-li__n"><strong>' + esc(it.name) + "</strong>" +
        "<span>" + money((it.unit || 0) * (it.qty || 0)) + " ج.م</span></div>" +
        '<div class="tbl-qty"><button type="button" data-i="' + i + '" data-d="-1" aria-label="أقل">−</button>' +
        "<span>" + (it.qty || 1) + "</span>" +
        '<button type="button" data-i="' + i + '" data-d="1" aria-label="أكتر">+</button></div></div>';
    }).join("");

    var head = mode === "pickup" ? "طلبك · استلام من الفرع" : "طلبك" + (table ? " · ترابيزة " + table : "");
    var note = mode === "pickup"
      ? "مفيش توصيل ولا رسوم — الطلب بيتجهّز وتستلمه من " + BRANCH + "، والدفع في الفرع."
      : "إنت قاعد في المحل — مفيش توصيل ولا حد أدنى. الدفع في الكاشير.";

    var slots = mode === "pickup"
      ? '<div class="tbl-field"><span>وقت الاستلام التقريبي</span><div class="tbl-slots">' +
        SLOTS.map(function (m, i) {
          return '<button type="button" class="tbl-slot" data-slot="' + m + '" aria-pressed="' + (i === 1 ? "true" : "false") + '">بعد ' + m + " دقيقة</button>";
        }).join("") + "</div></div>"
      : "";

    card.innerHTML =
      '<div class="tbl-sheet__head"><h2>' + head + "</h2>" +
      '<button type="button" class="tbl-sheet__x" aria-label="إغلاق">✕</button></div>' +
      '<p class="tbl-sheet__note">' + note + "</p>" +
      '<div class="tbl-sheet__items">' + items + "</div>" +
      slots +
      (mode === "pickup"
        ? '<label class="tbl-field"><span>الاسم</span><input id="tbl-name" placeholder="اسمك" value="' + esc(pickupName) + '"></label>' +
          '<label class="tbl-field"><span>رقم الموبايل (اختياري)</span><input id="tbl-phone" dir="ltr" inputmode="tel" placeholder="01xxxxxxxxx" value="' + esc(pickupPhone) + '"></label>'
        : "") +
      '<label class="tbl-field"><span>ملاحظات (اختياري)</span>' +
      '<input id="tbl-notes" placeholder="مثلًا: من غير شطة" value="' + esc(notes) + '"></label>' +
      '<div class="tbl-sum"><span>الإجمالي</span><strong>' + money(cartTotal(cart)) + " ج.م</strong></div>" +
      '<div class="tbl-sheet__foot"><button type="button" class="tbl-btn tbl-btn--go" data-send="1">ابعت الطلب للمطبخ</button>' +
      '<button type="button" class="tbl-btn tbl-btn--ghost" data-close="1">زوّد من المنيو</button></div>' +
      '<p class="tbl-sheet__fine">الطلب بيوصل للمطبخ' +
      (mode === "pickup" ? " كاستلام من الفرع" : " مربوط بترابيزة " + (table || "—")) + "، والكاشير بيأكده.</p>";
    bindSheet();
  }

  function bindSheet() {
    if (!sheet) return;
    $$("[data-close]", sheet).forEach(function (b) { b.addEventListener("click", closeSheet); });
    var x = $(".tbl-sheet__x", sheet);
    if (x) x.addEventListener("click", closeSheet);
    $$(".tbl-qty button", sheet).forEach(function (b) {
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
    $$(".tbl-slot", sheet).forEach(function (b) {
      b.addEventListener("click", function () {
        $$(".tbl-slot", sheet).forEach(function (o) { o.setAttribute("aria-pressed", o === b ? "true" : "false"); });
      });
    });
    var send = $("[data-send]", sheet);
    if (send) send.addEventListener("click", function () { sendFromSheet(); });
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

  function slotPicked() {
    var on = sheet ? $('.tbl-slot[aria-pressed="true"]', sheet) : null;
    return on ? parseInt(on.getAttribute("data-slot"), 10) : SLOTS[1];
  }

  function sendFromSheet() {
    var cart = getCart();
    if (!cart.length) return;
    var inp = $("#tbl-notes", sheet);
    var note = inp ? inp.value.trim() : "";
    if (inFlight) return;
    var kind = mode === "pickup" ? "pickup" : "table";
    var slot = kind === "pickup" ? slotPicked() : null;
    var id = stableOrderId(cartSignature(cart, kind, (table || "") + "/" + (slot || "")));
    var payload = {
      v: 1, type: "order", mode: kind, id: id, table: kind === "table" ? table : null,
      ts: Date.now(), status: "new", billId: billId(),
      items: cart.map(function (it) { return { qty: it.qty || 1, name: it.name, price: (it.unit || 0) * (it.qty || 1) }; }),
      total: cartTotal(cart), note: note, slot: slot,
      customer: kind === "pickup" ? { name: pickupName, phone: pickupPhone } : null,
      etaAt: slot ? Date.now() + slot * 60000 : null,
      text: orderText(kind, cart, table, note, { slot: slot })
    };
    submitOrder(payload);
  }

  /* ---------- إرسال + متابعة ---------- */
  function submitOrder(payload) {
    if (inFlight) return;
    inFlight = true;
    var card = sheet ? $(".tbl-sheet__card", sheet) : null;
    if (card) card.innerHTML =
      '<div class="tbl-done"><div class="tbl-wait"><span class="tbl-spin"></span></div>' +
      "<h2>بنبعت طلبك للمطبخ…</h2><p class=\"tbl-done__note\">ثانية واحدة.</p></div>";

    sendOrderEvent(payload).then(function () { return confirmOrder(payload.id); }).then(function (ok) {
      inFlight = false;
      if (!ok) { showSendError(payload); return; }
      clearPending();
      recordHistory(payload);
      setCart([]);
      ssSet(K_ORDER, { id: payload.id, table: payload.table, mode: payload.mode, status: "new", at: Date.now(), etaAt: payload.etaAt });
      showTracker(payload);
      startPolling();
      showSent(payload);
      // رجوع لصفحة متابعة نضيفة: بيصفّر سلة التطبيق من الذاكرة كمان
      setTimeout(function () { location.replace(trackingUrl(payload.id)); }, 900);
    });
  }

  function showSent(p) {
    var card = sheet ? $(".tbl-sheet__card", sheet) : null;
    if (!card) return;
    var where = p.mode === "pickup"
      ? "استلام من " + BRANCH + (p.slot ? " · بعد " + p.slot + " دقيقة" : "")
      : p.mode === "delivery" ? "توصيل للمنزل" : "ترابيزة " + p.table;
    var url = trackingUrl(p.id);
    card.innerHTML =
      '<div class="tbl-done"><div class="tbl-done__ic">' +
      '<svg viewBox="0 0 24 24" width="46" height="46" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="#2f6b4f"/><path d="M7 12.4l3.2 3.2L17 9" fill="none" stroke="#fffdf8" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
      "</div><h2>طلبك وصل المطبخ</h2>" +
      '<p class="tbl-done__id">رقم الطلب <b>' + p.id + "</b> · " + where + "</p>" +
      '<p class="tbl-done__note">تقدر تتابع الحالة من هنا في أي وقت — اللينك تحت شغال بعد ما تقفل الصفحة.</p>' +
      '<a class="tbl-btn tbl-btn--go" href="' + url + '">تابع طلبك</a>' +
      '<button type="button" class="tbl-btn tbl-btn--ghost" data-close="1">تمام</button></div>';
    bindSheet();
  }

  function showSendError(p) {
    var card = sheet ? $(".tbl-sheet__card", sheet) : null;
    if (!card) return;
    card.innerHTML =
      '<div class="tbl-done"><div class="tbl-done__ic">' +
      '<svg viewBox="0 0 24 24" width="46" height="46" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="#b3402c"/><path d="M12 6.5v7.5M12 17.4v.2" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/></svg>' +
      "</div><h2>الطلب ما وصلش للمطبخ</h2>" +
      '<p class="tbl-done__note">النت فصل أو حصلت مشكلة في الإرسال. سلة طلبك لسه موجودة — جرّب تاني، أو ابعته على واتساب.</p>' +
      '<button type="button" class="tbl-btn tbl-btn--go" data-retry="1">جرّب تاني</button>' +
      '<a class="tbl-btn tbl-btn--wa" target="_blank" rel="noopener" href="https://wa.me/' + CFG.phone +
      "?text=" + encodeURIComponent(p.text) + '">ابعته على واتساب</a>' +
      '<button type="button" class="tbl-btn tbl-btn--ghost" data-close="1">رجّعني للمنيو</button></div>';
    var r = $("[data-retry]", card);
    if (r) r.addEventListener("click", function () { submitOrder(p); });
    bindSheet();
  }

  function trackingUrl(id) {
    try {
      var u = new URL(location.href);
      u.searchParams.set("order", id);
      u.searchParams.delete("t");
      return u.toString();
    } catch (e) { return "?order=" + id; }
  }

  /* ---------- شريط المتابعة ---------- */
  var tracker = null;
  function removeTracker() {
    if (tracker && tracker.parentNode) tracker.parentNode.removeChild(tracker);
    tracker = null;
    document.body.classList.remove("has-tbl-track");
  }
  function statusLine(o) {
    var st = o.status || "new";
    if (st === "rejected") return STATUS_TXT.rejected;
    if (st === "out") return "طلبك خارج للتوصيل";
    if (st === "ready" && o.mode === "delivery") return "جاهز — بيتحضّر للتوصيل";
    if (st === "ready" && o.mode === "pickup") return "جاهز — تقدر تستلمه من " + BRANCH;
    if (st === "done") return o.mode === "pickup" ? "اترفع من الفرع — بالهنا والشفا" : "تم التسليم — بالهنا والشفا";
    return STATUS_TXT[st] || STATUS_TXT.new;
  }
  function showTracker(o) {
    if (!tracker) {
      tracker = el("div", "tbl-track");
      document.body.appendChild(tracker);
      document.body.classList.add("has-tbl-track");
    }
    var where = o.mode === "pickup" ? "استلام" : o.mode === "delivery" ? "توصيل" : (o.table ? "ترابيزة " + o.table : "");
    var eta = o.mode === "pickup" && o.etaAt && o.status !== "done" ? " · الاستلام حوالي " + hhmm(o.etaAt) : "";
    tracker.setAttribute("data-status", o.status || "new");
    tracker.innerHTML =
      '<span class="tbl-track__dot"></span>' +
      '<div class="tbl-track__txt"><b>طلبك ' + o.id + (where ? " · " + where : "") + "</b>" +
      "<span>" + statusLine(o) + eta + "</span></div>" +
      '<a class="tbl-track__go" href="' + trackingUrl(o.id) + '">متابعة</a>' +
      '<button type="button" class="tbl-track__x" aria-label="إغلاق">✕</button>';
    $(".tbl-track__x", tracker).addEventListener("click", function () { removeTracker(); ssDel(K_ORDER); });
  }
  function startPolling() {
    if (pollTimer) return;
    pollTimer = setInterval(function () {
      var saved = ssGet(K_ORDER);
      if (!saved || !saved.id) { clearInterval(pollTimer); pollTimer = null; return; }
      fetchEvents().then(function (evs) {
        var ord = null, latest = null;
        evs.forEach(function (e) {
          if (e.type === "order" && e.id === saved.id) ord = e;
          if (e.type === "status" && e.id === saved.id) latest = e.status;
        });
        if (latest && latest !== saved.status) {
          saved.status = latest;
          ssSet(K_ORDER, saved);
          updateHistoryStatus(saved.id, latest);
        }
        if (ord || latest) {
          var merged = ord || { id: saved.id, table: saved.table, mode: saved.mode, etaAt: saved.etaAt };
          merged.status = latest || saved.status;
          showTracker(merged);
          if (latest === "done") { setTimeout(function () { removeTracker(); ssDel(K_ORDER); }, 18000); }
        }
      });
    }, CFG.pollMs);
  }

  /* ---------- شاشة المتابعة (?order=) ---------- */
  /* ---------- تعديل الأوردر قبل تأكيد المطبخ ---------- */
  function editKey(id) { return "tbl.preview.edit." + id; }
  function readEdits(id) {
    try { var v = JSON.parse(localStorage.getItem(editKey(id)) || "null"); return Array.isArray(v) ? v : []; } catch (e) { return []; }
  }
  function writeEdits(id, arr) {
    try { localStorage.setItem(editKey(id), JSON.stringify(arr.slice(-10))); } catch (e) {}
  }
  function hasUndo(id) { return readEdits(id).length > 0; }

  var editSheet = null;
  function openEdit(order) {
    var draft = {
      id: order.id,
      items: (order.items || []).map(function (it) { return { qty: it.qty || 1, name: it.name, price: it.price || 0 }; }),
      note: order.note || ""
    };
    if (editSheet) { if (editSheet.parentNode) editSheet.parentNode.removeChild(editSheet); editSheet = null; }
    editSheet = el("div", "tbl-sheet");
    editSheet.innerHTML = '<div class="tbl-sheet__card"></div>';
    document.body.appendChild(editSheet);
    editSheet.addEventListener("click", function (e) { if (e.target === editSheet) closeEdit(); });

    function draftTotal() { return draft.items.reduce(function (a, it) { return a + (it.price || 0); }, 0); }

    function draw() {
      var card = $(".tbl-sheet__card", editSheet);
      var rows = draft.items.map(function (it, i) {
        var unit = it.qty ? (it.price || 0) / it.qty : it.price || 0;
        return '<div class="tbl-li"><div class="tbl-li__n"><strong>' + esc(it.name) + "</strong>" +
          "<span>" + money(unit) + " ج.م × " + it.qty + " = " + money(it.price) + " ج.م</span></div>" +
          '<div class="tbl-qty"><button type="button" data-q="' + i + '" data-d="-1">−</button>' +
          "<span>" + it.qty + "</span>" +
          '<button type="button" data-q="' + i + '" data-d="1">+</button>' +
          '<button type="button" class="tbl-del" data-del="' + i + '" aria-label="شيل">✕</button></div></div>';
      }).join("");
      card.innerHTML =
        '<div class="tbl-sheet__head"><h2>تعديل الطلب ' + esc(order.id) + "</h2>" +
        '<button type="button" class="tbl-sheet__x" aria-label="إغلاق">✕</button></div>' +
        '<p class="tbl-sheet__note">التعديل مسموح طول ما المطبخ لسه ما أكّدش.</p>' +
        '<div class="tbl-sheet__items">' + (rows || '<p class="tbl-sheet__empty">مفيش أصناف.</p>') + "</div>" +
        '<button type="button" class="tbl-btn tbl-btn--ghost" data-add="1">+ زوّد صنف من المنيو</button>' +
        '<label class="tbl-field"><span>ملاحظات</span><input id="tbl-edit-note" placeholder="مثلًا: من غير شطة" value="' + esc(draft.note) + '"></label>' +
        '<div class="tbl-sum"><span>إجمالي الطلب</span><strong>' + money(draftTotal()) + " ج.م</strong></div>" +
        '<div class="tbl-sheet__foot">' +
        '<button type="button" class="tbl-btn tbl-btn--go" data-save="1">حفظ التعديل</button>' +
        '<button type="button" class="tbl-btn tbl-btn--ghost" data-close="1">إلغاء</button></div>';

      $(".tbl-sheet__x", card).addEventListener("click", closeEdit);
      $$("[data-close]", card).forEach(function (b) { b.addEventListener("click", closeEdit); });
      $$(".tbl-qty button[data-q]", card).forEach(function (b) {
        b.addEventListener("click", function () {
          var i = parseInt(b.getAttribute("data-q"), 10), d = parseInt(b.getAttribute("data-d"), 10);
          var it = draft.items[i];
          if (!it) return;
          var unit = it.qty ? it.price / it.qty : it.price;
          var q = Math.max(0, it.qty + d);
          if (q === 0) draft.items.splice(i, 1);
          else { it.qty = q; it.price = Math.round(unit * q * 100) / 100; }
          draw();
        });
      });
      $$("[data-del]", card).forEach(function (b) {
        b.addEventListener("click", function () {
          draft.items.splice(parseInt(b.getAttribute("data-del"), 10), 1);
          draw();
        });
      });
      $("[data-add]", card).addEventListener("click", function () { openAddPicker(draft, draw); });
      $("[data-save]", card).addEventListener("click", function () {
        var n = $("#tbl-edit-note", card);
        draft.note = n ? n.value.trim() : "";
        if (!draft.items.length) { if (n) n.style.borderColor = "#b3402c"; return; }
        saveEdit(order, draft);
      });
    }
    draw();
  }
  function closeEdit() {
    if (editSheet && editSheet.parentNode) editSheet.parentNode.removeChild(editSheet);
    editSheet = null;
  }

  function openAddPicker(draft, redraw) {
    var items = $$(".tb-card").map(function (c) {
      var nameEl = $(".tb-card__name", c) || $(".tb-card__title", c);
      var priceEl = $(".tb-price", c);
      var name = nameEl ? nameEl.textContent.trim() : "";
      var price = priceEl ? parseFloat(String(priceEl.textContent).replace(/[^\d.]/g, "")) : 0;
      return name ? { name: name, price: price || 0 } : null;
    }).filter(Boolean);
    var card = $(".tbl-sheet__card", editSheet);
    card.innerHTML =
      '<div class="tbl-sheet__head"><h2>زوّد صنف</h2><button type="button" class="tbl-sheet__x">✕</button></div>' +
      '<div class="tbl-sheet__items">' + items.map(function (it, i) {
        return '<div class="tbl-li"><div class="tbl-li__n"><strong>' + esc(it.name) + "</strong><span>" + money(it.price) + " ج.م</span></div>" +
          '<button type="button" class="tbl-btn tbl-btn--ghost tbl-addbtn" data-addi="' + i + '">أضف</button></div>';
      }).join("") + "</div>" +
      '<div class="tbl-sheet__foot"><button type="button" class="tbl-btn tbl-btn--ghost" data-back="1">رجوع</button></div>';
    $(".tbl-sheet__x", card).addEventListener("click", function () { redraw(); });
    $("[data-back]", card).addEventListener("click", function () { redraw(); });
    $$("[data-addi]", card).forEach(function (b) {
      b.addEventListener("click", function () {
        var it = items[parseInt(b.getAttribute("data-addi"), 10)];
        var found = null;
        draft.items.forEach(function (x) { if (x.name === it.name) found = x; });
        if (found) { found.qty += 1; found.price = Math.round((found.price + it.price) * 100) / 100; }
        else draft.items.push({ qty: 1, name: it.name, price: it.price });
        redraw();
      });
    });
  }

  function saveEdit(order, draft) {
    var prev = { items: (order.items || []).map(function (i) { return { qty: i.qty, name: i.name, price: i.price }; }), note: order.note || "", total: order.total };
    var stack = readEdits(order.id);
    stack.push(prev);
    writeEdits(order.id, stack);

    var total = draft.items.reduce(function (a, it) { return a + (it.price || 0); }, 0);
    var lines = ["أهلًا " + CFG.brand + " 👋", "تعديل على الطلب " + order.id + ":"];
    draft.items.forEach(function (it) { lines.push((it.qty || 1) + " × " + it.name + " — " + money(it.price)); });
    lines.push("الإجمالي: " + money(total) + " ج.م");
    if (draft.note) lines.push("ملاحظات: " + draft.note);

    publish({
      v: 1, type: "order.edit", id: order.id, billId: order.billId || null,
      ts: Date.now(), items: draft.items, total: total, note: draft.note,
      rev: (order.rev || 1) + 1, text: lines.join("\n")
    }).then(function (ok) {
      if (!ok) { window.alert("التعديل ما وصلش للمطبخ. جرّب تاني."); return; }
      closeEdit();
      if (window.__tblRefresh) window.__tblRefresh();
    });
  }

  function undoEdit(order) {
    var stack = readEdits(order.id);
    if (!stack.length) return;
    var prev = stack.pop();
    writeEdits(order.id, stack);
    var total = prev.items.reduce(function (a, it) { return a + (it.price || 0); }, 0);
    publish({
      v: 1, type: "order.edit", id: order.id, billId: order.billId || null,
      ts: Date.now(), items: prev.items, total: total, note: prev.note || "",
      rev: (order.rev || 1) + 1, text: "تعديل على الطلب " + order.id
    }).then(function () { if (window.__tblRefresh) setTimeout(window.__tblRefresh, 600); });
  }

  function itemsSum(billOrders) {
    return billOrders.reduce(function (a, o) {
      return a + (o.items || []).reduce(function (x, it) { return x + (it.price || 0); }, 0);
    }, 0);
  }
  function deliveryFee(billOrders, total) {
    var first = billOrders[0] || {};
    if (first.mode !== "delivery") return 0;
    var fee = Math.round((total - itemsSum(billOrders)) * 100) / 100;
    return fee > 0 ? fee : 0;
  }

  function pluralOrders(n) {
    if (n === 1) return "طلب واحد";
    if (n === 2) return "طلبتين";
    if (n >= 3 && n <= 10) return n + " طلبات";
    return n + " طلب";
  }

  function invoiceText(billOrders, total, closed) {
    var lines = ["فاتورة " + CFG.brand, ""];
    billOrders.forEach(function (o) {
      (o.items || []).forEach(function (it) {
        lines.push((it.qty || 1) + " × " + it.name + " — " + (it.price || 0) + " ج.م");
      });
    });
    var fee = deliveryFee(billOrders, total);
    if (fee) lines.push("", "التوصيل: " + fee + " ج.م");
    lines.push("", "الإجمالي: " + total + " ج.م");
    lines.push(closed ? "الفاتورة مقفولة" : "الفاتورة مفتوحة");
    return lines.join("\n");
  }

  function renderTrackingPage(id) {
    var wrap = el("div", "tbl-trackpage");
    document.body.appendChild(wrap);
    document.body.classList.add("tbl-on-trackpage");
    var bill = null;

    function money2(n) { return (Math.round((n || 0) * 100) / 100).toString(); }
    function kindLabel(o) {
      if (o.mode === "pickup") return "استلام من الفرع";
      if (o.mode === "delivery") return "توصيل";
      return o.table ? "ترابيزة " + o.table : "في المحل";
    }
    function dateStr(ts) {
      try {
        return new Date(ts).toLocaleString("ar-EG-u-nu-latn", {
          day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit"
        });
      } catch (e) { return ""; }
    }

    function historyHtml(currentBillId) {
      var h = readHistory().filter(function (b) { return b.id !== currentBillId; });
      if (!h.length) return '<p class="tbl-hist__empty">مفيش طلبات قديمة على الجهاز ده.</p>';
      return h.map(function (b) {
        var lines = b.orders.map(function (o) {
          var its = (o.items || []).map(function (it) {
            return '<div class="tbl-hist__li">' + (it.qty || 1) + "× " + esc(it.name) +
              '<em>' + money2(it.price) + " ج.م</em></div>";
          }).join("");
          var st = o.status || "new";
          return '<div class="tbl-hist__order"><div class="tbl-hist__ohead">' +
            "<b>" + o.orderId + "</b><span>" + (STATUS_TXT[st] || STATUS_TXT.new) + "</span>" +
            '<em>' + money2(o.total) + " ج.م</em></div>" + its + "</div>";
        }).join("");
        return '<details class="tbl-hist__bill"><summary>' +
          '<span>' + dateStr(b.ts) + "</span><b>" + money2(b.total) + " ج.م</b></summary>" +
          '<div class="tbl-hist__meta">' + kindLabel(b) + " · " + pluralOrders(b.orders.length) + " · " + b.id + "</div>" +
          lines + "</details>";
      }).join("");
    }

    function render(o, billOrders) {
      var total = billOrders.reduce(function (a, x) { return a + (x.total || 0); }, 0);
      var closed = !!bill && !!closedBills[bill.id];
      var ordersHtml = billOrders.map(function (x) {
        var its = (x.items || []).map(function (it) {
          var unit = it.qty ? (it.price || 0) / it.qty : (it.price || 0);
          return '<div class="tbl-hist__li">' + (it.qty || 1) + "× " + esc(it.name) +
            '<em>' + money2(unit) + " × " + (it.qty || 1) + " = " + money2(it.price) + " ج.م</em></div>";
        }).join("");
        var editable = (x.status || "new") === "new";
        var acts = editable
          ? '<div class="tbl-edit__acts">' +
            '<button type="button" class="tbl-btn tbl-btn--ghost" data-edit="' + x.id + '">عدّل الطلب</button>' +
            (hasUndo(x.id) ? '<button type="button" class="tbl-btn tbl-btn--ghost" data-undo="' + x.id + '">رجّع التعديل الأخير</button>' : "") +
            "</div>"
          : '<p class="tbl-lock">المطبخ أكّد طلبك — مينفعش تعدّل، كلّم الكاشير.</p>';
        return '<div class="tbl-bill__order" data-status="' + (x.status || "new") + '">' +
          '<div class="tbl-bill__ohead"><b>' + x.id + (x.edited ? " ✏️" : "") + "</b><span>" + (STATUS_TXT[x.status] || STATUS_TXT.new) + "</span></div>" +
          its +
          '<div class="tbl-bill__osum">إجمالي الطلب: <b>' + money2(x.total) + " ج.م</b></div>" +
          acts + "</div>";
      }).join("");

      wrap.innerHTML =
        '<div class="tbl-trackpage__card">' +
        '<div class="tbl-trackpage__top"><h1>' + (o ? "طلبك " + esc(o.id) : "طلباتك") + "</h1>" +
        "<p>" + (o ? statusLine(o) + (o.mode === "pickup" && o.etaAt ? " · الاستلام حوالي " + hhmm(o.etaAt) : "") : "") + "</p></div>" +
        '<div class="tbl-inv__brand">' + CFG.brand + " · " + dateStr(o ? o.ts : Date.now()) + "</div>" +
        '<p class="tbl-inv__kind">' + kindLabel(o || {}) +
        (o && o.mode === "delivery" && o.customer && o.customer.address ? " · " + esc(o.customer.address) : "") +
        (o && o.mode === "pickup" && o.etaAt ? " · الاستلام حوالي " + hhmm(o.etaAt) : "") + "</p>" +
        '<div class="tbl-bill">' +
        '<div class="tbl-bill__head"><span>' + (closed ? "فاتورتك اتقفلت" : "فاتورتك الحالية") + "</span><b>" + money2(total) + " ج.م</b></div>" +
        (deliveryFee(billOrders, total)
          ? '<div class="tbl-bill__fee"><span>الأصناف</span><span>' + money2(itemsSum(billOrders)) + " ج.م</span></div>" +
            '<div class="tbl-bill__fee"><span>التوصيل</span><span>' + money2(deliveryFee(billOrders, total)) + " ج.م</span></div>"
          : "") +
        (ordersHtml || '<p class="tbl-hist__empty">مفيش أوردرات في الفاتورة دي.</p>') +
        "</div>" +
        (closed
          ? '<a class="tbl-btn tbl-btn--go" href="./" data-newbill="1">ابدأ فاتورة جديدة</a>'
          : '<a class="tbl-btn tbl-btn--go" href="./">أضف طلب تاني</a>') +
        '<div class="tbl-inv__acts">' +
        '<button type="button" class="tbl-btn tbl-btn--ghost" data-print="1">اطبع الفاتورة / احفظ PDF</button>' +
        '<a class="tbl-btn tbl-btn--wa" target="_blank" rel="noopener" href="https://wa.me/?text=' +
        encodeURIComponent(invoiceText(billOrders, total, closed)) + '">شارك الفاتورة على واتساب</a>' +
        "</div>" +
        '<h2 class="tbl-hist__title">طلباتك القديمة</h2>' +
        '<div class="tbl-hist">' + historyHtml(bill ? bill.id : null) + "</div>" +
        '<a class="tbl-btn tbl-btn--ghost" href="./">ارجع للمنيو</a></div>';
    }

    var closedBills = {};
    var currentBillOrders = null;
    function poll() {
      fetchEvents().then(function (evs) {
        var mine = null, statuses = {};
        evs.forEach(function (e) { if (e.type === "bill.close" && e.billId) closedBills[e.billId] = e.ts; });
        evs.forEach(function (e) {
          if (e.type === "order" && e.id === id) mine = e;
          if (e.type === "status" && e.id) statuses[e.id] = e.status;
        });
        if (!mine) {
          wrap.innerHTML = '<div class="tbl-trackpage__card"><h1>مش لاقيين الطلب ده</h1>' +
            '<p class="tbl-trackpage__fine">اتأكد من الرقم أو ارجع للمنيو.</p>' +
            '<a class="tbl-btn tbl-btn--ghost" href="./">ارجع للمنيو</a></div>';
          return;
        }
        mine.status = statuses[id] || mine.status;
        bill = { id: mine.billId || "" };
        var billOrders = evs.filter(function (e) {
          return e.type === "order" && mine.billId && e.billId === mine.billId;
        }).map(function (e) {
          e.status = statuses[e.id] || e.status;
          return e;
        }).sort(function (a, b) { return (a.ts || 0) - (b.ts || 0); });
        if (!billOrders.length) billOrders = [mine];
        var edits = {};
        evs.forEach(function (e) { if (e.type === "order.edit" && e.id) edits[e.id] = e; });
        billOrders.forEach(function (x) {
          var ed = edits[x.id];
          if (!ed) return;
          x.items = ed.items || x.items;
          x.total = ed.total != null ? ed.total : x.total;
          x.note = ed.note || "";
          x.edited = true;
        });
        currentBillOrders = billOrders;
        render(mine, billOrders);
      });
    }
    document.addEventListener("click", function (e) {
      if (e.target.closest && e.target.closest("[data-print]")) { window.print(); return; }
      var eb = e.target.closest ? e.target.closest("[data-edit]") : null;
      if (eb && currentBillOrders) {
        var oid2 = eb.getAttribute("data-edit");
        var found2 = null;
        currentBillOrders.forEach(function (x) { if (x.id === oid2) found2 = x; });
        if (found2) { openEdit(found2); return; }
      }
      var ub = e.target.closest ? e.target.closest("[data-undo]") : null;
      if (ub && currentBillOrders) {
        var oid3 = ub.getAttribute("data-undo");
        currentBillOrders.forEach(function (x) { if (x.id === oid3) undoEdit(x); });
        return;
      }
      if (e.target.closest && e.target.closest("[data-newbill]")) {
        var cur = null;
        try { cur = sessionStorage.getItem(K_BILL); } catch (err) {}
        var viewing = bill ? bill.id : null;
        if (cur && viewing && cur !== viewing) {
          if (!window.confirm("عندك فاتورة مفتوحة تانية. تقفلها وتبدأ واحدة جديدة؟")) {
            e.preventDefault();
            return;
          }
        }
        try { sessionStorage.removeItem(K_BILL); } catch (err) {}
      }
    }, true);
    window.__tblRefresh = poll;
    poll();
    setInterval(poll, CFG.pollMs);
  }

  /* ---------- اعتراض شيت التوصيل (شيل «اطلب واتس») ---------- */
  function sheetValues() {
    var dlg = $("dialog.tb-sheet");
    if (!dlg) return null;
    var inputs = $$("input", dlg);
    var name = "", phone = "", addr = "";
    inputs.forEach(function (i) {
      var ph = (i.getAttribute("placeholder") || "");
      if (/اسمك/.test(ph)) name = i.value.trim();
      else if (/01x|موبايل|هاتف/i.test(ph)) phone = i.value.trim();
      else if (/الشارع|العنوان|عمارة/i.test(ph)) addr = i.value.trim();
    });
    var pickupChip = null;
    $$(".tb-choice__row button", dlg).forEach(function (b) {
      if (/استلام/.test(b.textContent) && b.classList.contains("is-on")) pickupChip = true;
    });
    var totalEl = $(".tb-total strong", dlg) || $(".tb-sum strong", dlg);
    var total = totalEl ? parseFloat(String(totalEl.textContent).replace(/[^\d.]/g, "")) || null : null;
    var note = "";
    inputs.forEach(function (i) {
      var ph = (i.getAttribute("placeholder") || "");
      if (/ملاحظات/.test(ph)) note = i.value.trim();
    });
    return { name: name, phone: phone, address: addr, note: note, total: total, pickup: !!pickupChip, dlg: dlg };
  }

  function captureDelivery(btn) {
    if (inFlight) return false;
    var v = sheetValues();
    if (!v) return false;
    var cart = getCart();
    if (!cart.length) return false;
    var kind = v.pickup ? "pickup" : "delivery";
    var slot = kind === "pickup" ? SLOTS[1] : null;
    var id = stableOrderId(cartSignature(cart, kind, (v.phone || "") + "/" + (slot || "")));
    var payload = {
      v: 1, type: "order", mode: kind, id: id, table: null, ts: Date.now(), status: "new", billId: billId(),
      customer: { name: v.name, phone: v.phone, address: v.address },
      items: cart.map(function (it) { return { qty: it.qty || 1, name: it.name, price: (it.unit || 0) * (it.qty || 1) }; }),
      total: v.total != null ? v.total : cartTotal(cart),
      note: v.note, slot: slot, etaAt: slot ? Date.now() + slot * 60000 : null,
      text: orderText(kind, cart, null, v.note, { slot: slot })
    };
    try { v.dlg.close(); } catch (e) {}
    openSheet();
    var card = $(".tbl-sheet__card", sheet);
    if (card) card.innerHTML =
      '<div class="tbl-done"><div class="tbl-wait"><span class="tbl-spin"></span></div>' +
      "<h2>بنبعت طلبك للمطبخ…</h2><p class=\"tbl-done__note\">ثانية واحدة.</p></div>";
    inFlight = true;
    sendOrderEvent(payload).then(function () { return confirmOrder(id); }).then(function (ok) {
      inFlight = false;
      if (!ok) { showSendError(payload); return; }
      clearPending();
      recordHistory(payload);
      setCart([]);
      ssSet(K_ORDER, { id: id, mode: kind, status: "new", at: Date.now(), etaAt: payload.etaAt });
      showTracker(payload);
      startPolling();
      showSent(payload);
      setTimeout(function () { location.replace(trackingUrl(id)); }, 900);
    });
    return true;
  }

  /* ---------- تعديل شيت التوصيل (شيل واتساب + استلام الفرع) ---------- */
  function relabelSheet() {
    var dlg = $("dialog.tb-sheet");
    if (!dlg || !dlg.open) return;
    $$("button", dlg).forEach(function (b) {
      var t = b.textContent || "";
      if (/واتساب/.test(t) && /ابعت/.test(t)) b.textContent = "ابعت الطلب للمطبخ";
    });
    $$("p", dlg).forEach(function (p) {
      var t = p.textContent || "";
      if (/واتساب/.test(t) && /الكاشير/.test(t)) p.textContent = "الطلب بيوصل للمطبخ، والكاشير بيأكده.";
    });
  }

  var sheetWatchTimer = null;
  function watchSheet() {
    var dlg = $("dialog.tb-sheet");
    if (!dlg) {
      if (!sheetWatchTimer) sheetWatchTimer = setInterval(watchSheet, 800);
      return;
    }
    if (sheetWatchTimer) { clearInterval(sheetWatchTimer); sheetWatchTimer = null; }
    if (dlg.getAttribute("data-watched")) return;
    dlg.setAttribute("data-watched", "1");
    new MutationObserver(function () { if (dlg.open) relabelSheet(); })
      .observe(dlg, { attributes: true, attributeFilter: ["open"], childList: true, subtree: true });
    // شرائح «استلام من الفرع» جوه الشيت القديم
    dlg.addEventListener("click", function (e) {
      var chip = e.target.closest ? e.target.closest(".tb-choice__row button") : null;
      if (!chip) return;
      if (!/استلام/.test(chip.textContent || "")) return;
      e.preventDefault();
      e.stopPropagation();
      try { dlg.close(); } catch (err) {}
      setMode("pickup", true);
      openSheet();
    }, true);
  }

  /* ---------- التشغيل ---------- */
  function boot() {
    var params = new URLSearchParams(location.search);
    var orderParam = params.get("order");
    var raw = params.get("t") !== null ? params.get("t") : params.get("table");

    // صفحة متابعة طلب
    if (orderParam && /^TB-[A-Z0-9]+$/i.test(orderParam)) {
      removeBar();
      renderTrackingPage(orderParam.toUpperCase());
      return;
    }

    mode = getMode();
    if (raw !== null) {
      var n = /^\d{1,2}$/.test(String(raw).trim()) ? parseInt(raw, 10) : null;
      if (n && n >= 1 && n <= CFG.tables) {
        table = n; tableAsked = true; mode = "table";
        ssSet(K_TABLE, n);
        try { sessionStorage.setItem(K_MODE, "table"); } catch (e) {}
      }
      else { tableAsked = true; mode = null; ssDel(K_TABLE); }
    } else if (mode === "table") {
      var s = ssGet(K_TABLE);
      if (typeof s === "number" && s >= 1 && s <= CFG.tables) { table = s; tableAsked = true; }
    }

    // رجوع بالباك من غير ?t ومن غير مسار = حالة نضيفة
    if (raw === null && !mode) { ssDel(K_TABLE); table = null; tableAsked = false; }

    renderBar();
    renderPill();
    watchSheet();

    var last = ssGet(K_ORDER);
    if (last && last.status === "done") { ssDel(K_ORDER); }
    if (last && last.id && Date.now() - last.at < 6 * 3600 * 1000 && last.status !== "done") {
      showTracker(last);
      startPolling();
    }

    // أول شاشة: اختيار المسار
    if (!table && !mode && !sessionStorage.getItem("tbl.preview.asked")) {
      try { sessionStorage.setItem("tbl.preview.asked", "1"); } catch (e) {}
      setTimeout(openChooser, 600);
    }

    // اعتراض السلة وزرار الإرسال
    document.addEventListener("click", function (e) {
      var cartBtn = e.target.closest ? e.target.closest(".tb-nav__cart") : null;
      if (cartBtn) {
        if (table || mode === "pickup") { e.preventDefault(); e.stopPropagation(); openSheet(); return; }
        if (mode === "delivery") return; // شيت التوصيل بتاع الموقع
        e.preventDefault(); e.stopPropagation(); openChooser(); return;
      }
      // زرار «ابعت الطلب على واتساب» جوه شيت التوصيل
      var sendBtn = e.target.closest ? e.target.closest("dialog.tb-sheet .tb-sheet__actions button") : null;
      if (sendBtn) {
        e.preventDefault(); e.stopPropagation();
        captureDelivery(sendBtn);
        return;
      }
      var a = e.target.closest ? e.target.closest('a[href*="wa.me"]') : null;
      if (a) {
        var inSheet = a.closest("dialog.tb-sheet");
        if (inSheet) {                       // زرار الإرسال في شيت التوصيل
          e.preventDefault(); e.stopPropagation();
          captureDelivery(a);
          return;
        }
        if (table) tagDirect(a);
      }
    }, true);
  }

  function tagDirect(anchor) {
    var href = anchor.getAttribute("href") || "";
    if (href.indexOf("wa.me") === -1 || !table) return;
    if (anchor.getAttribute("data-tbl-ok")) return;
    var u; try { u = new URL(href); } catch (e) { return; }
    var text = u.searchParams.get("text") || "";
    if (!text || text.indexOf("ترابيزة") !== -1) return;
    var lines = text.split("\n");
    lines.unshift("🪑 ترابيزة " + table + " — الطلب جاي من QR الترابيزة", "");
    u.searchParams.set("text", lines.join("\n"));
    anchor.setAttribute("href", u.toString());
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
