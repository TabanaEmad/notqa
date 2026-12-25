/* ============================================================
   طبقة الترابيزات — منيو لقمة
   - رقم الترابيزة من ?t=N بس (مفيش اعتماد على محفوظ قديم)
   - شريط «إنت قاعد على ترابيزة N»
   - طلب داخل المحل: سلة ترابيزة (مفيش توصيل ولا حد أدنى)
   - الطلب بيوصل لوحة المطبخ والعميل بيتابع حالته
   ============================================================ */
(function () {
  "use strict";

  var T = window.TBL || {};
  var CFG = {
    tables: T.tables || 12,
    phone: T.phone || "201093960624",
    bus: T.bus || "https://ntfy.hostux.net/tablia-tbl-4k7q2m9x",
    cartKey: T.cartKey || "almenu.cart.v1",
    brand: T.brand || "لقمة",
    pollMs: 10000
  };

  var K_TABLE = "tbl.preview.table";
  var K_ORDER = "tbl.preview.order";

  var table = null;
  var tableAsked = false;   // العميل طلب «طلب في المحل» بنفسه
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
  function ssGet(k) { try { return JSON.parse(sessionStorage.getItem(k) || "null"); } catch (e) { return null; } }
  function ssSet(k, v) { try { sessionStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function ssDel(k) { try { sessionStorage.removeItem(k); } catch (e) {} }

  /* ---------- رقم الترابيزة من اللينك ---------- */
  function rawTableParam() {
    try {
      var p = new URLSearchParams(location.search);
      var v = p.get("t");
      if (v === null) v = p.get("table");
      return v;
    } catch (e) { return null; }
  }
  function parseTable(v) {
    if (v === null || v === undefined) return null;
    v = String(v).trim();
    if (!/^\d{1,2}$/.test(v)) return null;          // ?t=5abc مرفوض
    var n = parseInt(v, 10);
    if (!(n >= 1 && n <= CFG.tables)) return null;   // ?t=999 مرفوض
    return n;
  }

  /* ---------- السلة (نفس مفتاح الموقع) + احتياطي في الذاكرة ---------- */
  var memCart = null;
  var storageBroken = false;
  function storageWorks() {
    try {
      localStorage.setItem("__tbl_probe", "1");
      localStorage.removeItem("__tbl_probe");
      return true;
    } catch (e) { return false; }
  }
  function getCart() {
    if (memCart) return memCart.slice();
    try {
      var c = JSON.parse(localStorage.getItem(CFG.cartKey) || "null");
      return Array.isArray(c) ? c : [];
    } catch (e) { return []; }
  }
  function setCart(c) {
    if (storageBroken) { memCart = c.slice(); }
    try { localStorage.setItem(CFG.cartKey, JSON.stringify(c)); } catch (e) { memCart = c.slice(); storageBroken = true; }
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
  // تأكيد إن الطلب وصل فعلًا للوحة (مش بس إن الإرسال اتبعت)
  function confirmOrder(id, tries) {
    tries = tries || 0;
    return fetchEvents().then(function (evs) {
      var found = evs.some(function (e) { return e.type === "order" && e.id === id; });
      if (found) return true;
      if (tries >= 2) return false;
      return new Promise(function (r) { setTimeout(r, 900); }).then(function () { return confirmOrder(id, tries + 1); });
    });
  }

  function newOrderId() {
    return "TB-" + Date.now().toString(36).slice(-5).toUpperCase() + Math.random().toString(36).slice(2, 4).toUpperCase();
  }

  /* ---------- الشريط ---------- */
  var bar = null;
  function removeBar() {
    if (bar && bar.parentNode) bar.parentNode.removeChild(bar);
    bar = null;
  }
  function renderBar() {
    if (!table && !tableAsked) { removeBar(); return; }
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
        "<span>" + (rawTableParam() ? "الكود مش مقروء — اختار رقم ترابيزتك" : "عشان طلبك يوصل للمطبخ على الترابيزة الصح") + "</span></div>" +
        '<button type="button" class="tbl-bar__btn">اختار</button>';
    }
    bar.style.cursor = "pointer";
    bar.setAttribute("role", "button");
    bar.setAttribute("tabindex", "0");
    if (!bar.getAttribute("data-bound")) {
      bar.setAttribute("data-bound", "1");
      bar.addEventListener("click", function () { openPicker(); });
      bar.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") openPicker(); });
    }
  }

  /* ---------- زرار «طلب في المحل» ---------- */
  var pill = null;
  function renderPill() {
    if (table) {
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
      '<button type="button" class="tbl-picker__clear" data-clear="1">أنا مش على ترابيزة — رجّعني للمنيو</button>' +
      "</div>";
    document.body.appendChild(picker);
    $(".tbl-picker__x", picker).addEventListener("click", closePicker);
    $("[data-clear]", picker).addEventListener("click", function () { clearTable(); closePicker(); });
    picker.addEventListener("click", function (e) { if (e.target === picker) closePicker(); });
    Array.prototype.forEach.call(picker.querySelectorAll(".tbl-picker__t"), function (b) {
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
    renderBar();
    renderPill();
    try {
      var u = new URL(location.href);
      u.searchParams.delete("t");
      u.searchParams.delete("table");
      history.replaceState(null, "", u.toString());
    } catch (e) {}
  }

  function setTable(n) {
    if (table !== n) {
      // ترابيزة جديدة = طلب قديم مالوش لازمة على الجهاز
      ssDel(K_ORDER);
      removeTracker();
      if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
    }
    table = n;
    tableAsked = true;
    ssSet(K_TABLE, n);
    renderBar();
    renderPill();
    try {
      var u = new URL(location.href);
      u.searchParams.set("t", String(n));
      history.replaceState(null, "", u.toString());
    } catch (e) {}
  }

  /* ---------- شيت طلب الترابيزة ---------- */
  var sheet = null;
  var notes = "";

  function orderText(cart, n, note) {
    var lines = ["أهلًا " + CFG.brand + " 👋", "عايز أطلب:"];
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
    var card0 = $(".tbl-sheet__card", sheet);
    if (card0) card0.innerHTML =
      '<div class="tbl-done"><div class="tbl-wait"><span class="tbl-spin"></span></div>' +
      "<h2>بنبعت طلبك للمطبخ…</h2>" +
      '<p class="tbl-done__note">ثانية واحدة.</p></div>';

    sendOrderEvent(payload).then(function () { return confirmOrder(id); }).then(function (ok) {
      if (!ok) { showSendError(text, payload); return; }
      ssSet(K_ORDER, { id: id, table: table, status: "new", at: Date.now() });
      setCart([]);
      showTracker(id, table, "new");
      startPolling();
      showSent(id, table, text);
    });

    function showSent(oid, tbl, msgText) {
    var card = $(".tbl-sheet__card", sheet);
    if (!card) return;
    card.innerHTML =
      '<div class="tbl-done"><div class="tbl-done__ic">' +
      '<svg viewBox="0 0 24 24" width="46" height="46" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="#2f6b4f"/><path d="M7 12.4l3.2 3.2L17 9" fill="none" stroke="#fffdf8" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
      "</div>" +
      "<h2>طلبك وصل المطبخ</h2>" +
      '<p class="tbl-done__id">رقم الطلب <b>' + oid + "</b>" + (tbl ? " · ترابيزة " + tbl : "") + "</p>" +
      '<p class="tbl-done__note">هنأكده ونبدأ نحضّره على طول. تقدر تتابع الحالة من الشريط اللي تحت.</p>' +
      '<button type="button" class="tbl-btn tbl-btn--go" data-close="1">تمام</button>' +
      '<a class="tbl-btn tbl-btn--wa" target="_blank" rel="noopener" href="https://wa.me/' + CFG.phone +
      "?text=" + encodeURIComponent(msgText) + '">ابعته كمان على واتساب</a></div>';
    bindSheet();
    }

    function showSendError(msgText, payload) {
      var card = $(".tbl-sheet__card", sheet);
      if (!card) return;
      card.innerHTML =
        '<div class="tbl-done"><div class="tbl-done__ic">' +
        '<svg viewBox="0 0 24 24" width="46" height="46" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="#b3402c"/><path d="M12 6.5v7.5M12 17.4v.2" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/></svg>' +
        "</div>" +
        "<h2>الطلب ما وصلش للمطبخ</h2>" +
        '<p class="tbl-done__note">النت فصل أو حصلت مشكلة في الإرسال. سلة طلبك لسه موجودة — جرّب تاني، أو ابعته على واتساب.</p>' +
        '<button type="button" class="tbl-btn tbl-btn--go" data-retry="1">جرّب تاني</button>' +
        '<a class="tbl-btn tbl-btn--wa" target="_blank" rel="noopener" href="https://wa.me/' + CFG.phone +
        "?text=" + encodeURIComponent(msgText) + '">ابعته على واتساب</a>' +
        '<button type="button" class="tbl-btn tbl-btn--ghost" data-close="1">رجّعني للمنيو</button></div>';
      var r = $("[data-retry]", card);
      if (r) r.addEventListener("click", function () { sendOrder(); });
      bindSheet();
    }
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
  function removeTracker() {
    if (tracker && tracker.parentNode) tracker.parentNode.removeChild(tracker);
    tracker = null;
    document.body.classList.remove("has-tbl-track");
  }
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
    $(".tbl-track__x", tracker).addEventListener("click", function () { removeTracker(); ssDel(K_ORDER); });
  }
  function startPolling() {
    if (pollTimer) return;
    pollTimer = setInterval(function () {
      var saved = ssGet(K_ORDER);
      if (!saved || !saved.id) { clearInterval(pollTimer); pollTimer = null; return; }
      fetchEvents().then(function (evs) {
        var latest = null;
        evs.forEach(function (e) { if (e.type === "status" && e.id === saved.id) latest = e.status; });
        if (latest && latest !== saved.status) {
          saved.status = latest;
          ssSet(K_ORDER, saved);
          showTracker(saved.id, saved.table, latest);
        }
      });
    }, CFG.pollMs);
  }

  /* ---------- لينكات واتساب المباشرة ---------- */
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

  /* ---------- التشغيل ---------- */
  function boot() {
    var raw = rawTableParam();
    var fromUrl = parseTable(raw);
    if (fromUrl) {
      table = fromUrl;
      tableAsked = true;
      ssSet(K_TABLE, fromUrl);
    } else if (raw !== null) {
      // فيه ?t بس مش سليم → اسأل، ومتستخدمش أي محفوظ
      tableAsked = true;
      ssDel(K_TABLE);
    } else {
      // مفيش ?t خالص: مفيش شريط، بس ممكن يكون العميل اختار من نفس التاب
      var s = ssGet(K_TABLE);
      if (typeof s === "number" && s >= 1 && s <= CFG.tables) { table = s; tableAsked = true; }
    }

    renderBar();
    renderPill();

    var last = ssGet(K_ORDER);
    if (last && last.id && (!table || last.table === table) && Date.now() - last.at < 6 * 3600 * 1000) {
      showTracker(last.id, last.table, last.status || "new");
      startPolling();
    }

    document.addEventListener("click", function (e) {
      var cartBtn = e.target.closest ? e.target.closest(".tb-nav__cart") : null;
      if (cartBtn) {
        if (table) {
          e.preventDefault(); e.stopPropagation(); openSheet(); return;
        }
        // مش على ترابيزة: لو العميل قال «طلب في المحل» نطلب الرقم، وإلا نسيب شيت التوصيل
        if (tableAsked) { e.preventDefault(); e.stopPropagation(); openPicker(); return; }
        return;
      }
      var a = e.target.closest ? e.target.closest('a[href*="wa.me"]') : null;
      if (a) tagDirect(a);
    }, true);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
