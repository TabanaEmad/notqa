/* لوحة طلبات لقمة — ترابيزة / توصيل / استلام فرع */
(function () {
  "use strict";

  var T = window.TBL || {};
  var CFG = {
    bus: T.bus || "https://ntfy.hostux.net/tablia-tbl-4k7q2m9x",
    busTest: T.busTest || "https://ntfy.hostux.net/tablia-test-only-7k2",
    pollMs: 6000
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

  CFG.bus = pickBus(CFG.bus, CFG.busTest);
  var orders = [];
  var knownIds = null;
  var filter = "all";
  var lastFetchOk = null;
  var audioCtx = null;

  var LABEL = { new: "جديد", cooking: "بيتجهّز", ready: "جاهز", out: "خرج للتوصيل", done: "تم", rejected: "مرفوض" };

  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function h(tag, cls, html) {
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
  function timeStr(ts) {
    try { return new Date(ts).toLocaleTimeString("ar-EG-u-nu-latn", { hour: "2-digit", minute: "2-digit" }); } catch (e) { return ""; }
  }
  function ago(ts) {
    var s = Math.floor((Date.now() - ts) / 1000);
    if (s < 60) return "دلوقتي";
    var m = Math.floor(s / 60);
    if (m < 60) return "من " + (m === 1 ? "دقيقة" : m === 2 ? "دقيقتين" : m + " دقيقة");
    var hh = Math.floor(s / 3600);
    if (hh < 24) return "من " + (hh === 1 ? "ساعة" : hh === 2 ? "ساعتين" : hh + " ساعة");
    var dd = Math.floor(s / 86400);
    return "من " + (dd === 1 ? "يوم" : dd === 2 ? "يومين" : dd + " يوم");
  }

  /* ---------- القناة ---------- */
  function fetchEvents() {
    return fetch(CFG.bus + "/json?poll=1&since=12h", { cache: "no-store" })
      .then(function (r) { lastFetchOk = r.ok; return r.ok ? r.text() : ""; })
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
      .catch(function () { lastFetchOk = false; return []; });
  }
  function publish(payload) {
    return fetch(CFG.bus, { method: "POST", body: JSON.stringify(payload), mode: "cors" })
      .then(function (r) { return r.ok; })
      .catch(function () { return false; });
  }
  function setStatus(id, status) {
    var payload = { v: 1, type: "status", id: id, status: status, ts: Date.now() };
    return publish(payload).then(function (ok) {
      if (ok) return true;
      return new Promise(function (r) { setTimeout(r, 700); }).then(function () { return publish(payload); });
    });
  }

  var closedBills = {};
  function fold(evs) {
    var byId = {};
    closedBills = {};
    evs.sort(function (a, b) { return (a._t || 0) - (b._t || 0); });
    var resetTs = 0;
    evs.forEach(function (e) { if (e.type === "reset" && (e.ts || e._t) > resetTs) resetTs = e.ts || e._t; });
    evs.forEach(function (e) {
      if (e.type === "order" && e.id) {
        if (resetTs && (e.ts || e._t) < resetTs) return;
        if (!byId[e.id]) {
          byId[e.id] = {
            id: e.id, billId: e.billId || null,
            mode: e.mode || (e.table ? "table" : "delivery"), table: e.table,
            customer: e.customer || null, ts: e.ts || e._t, items: e.items || [],
            total: e.total, note: e.note || "", text: e.text || "",
            slot: e.slot || null, etaAt: e.etaAt || null, status: e.status || "new"
          };
        }
      } else if (e.type === "order.edit" && e.id && byId[e.id]) {
        var tgt = byId[e.id];
        tgt.items = e.items || tgt.items;
        tgt.total = e.total != null ? e.total : tgt.total;
        tgt.note = e.note || "";
        tgt.text = e.text || tgt.text;
        tgt.edited = true;
        tgt.editedAt = e.ts || e._t;
        tgt.rev = e.rev || (tgt.rev || 1) + 1;
      } else if (e.type === "bill.close" && e.billId) {
        closedBills[e.billId] = e.ts || e._t;
      } else if (e.type === "status" && e.id && byId[e.id]) {
        byId[e.id].status = e.status;
        byId[e.id].statusAt = e.ts || e._t;
      }
    });
    return Object.keys(byId).map(function (k) { return byId[k]; });
  }

  /* ---------- صوت ---------- */
  function beep() {
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      var t = audioCtx.currentTime;
      [880, 1180].forEach(function (f, i) {
        var o = audioCtx.createOscillator(), g = audioCtx.createGain();
        o.type = "sine"; o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, t + i * 0.16);
        g.gain.exponentialRampToValueAtTime(0.22, t + i * 0.16 + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.16 + 0.15);
        o.connect(g); g.connect(audioCtx.destination);
        o.start(t + i * 0.16); o.stop(t + i * 0.16 + 0.18);
      });
    } catch (e) {}
  }
  function alertNew(n) {
    try { if (navigator.vibrate) navigator.vibrate([120, 60, 120]); } catch (e) {}
    beep();
    var t = h("div", "toast", "🔔 طلب جديد" + (n > 1 ? " × " + n : "") + " — تحت في اللوحة");
    document.body.appendChild(t);
    setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 5000);
  }

  /* ---------- الرسم ---------- */
  function kindBadge(o) {
    if (o.mode === "pickup") {
      return '<div class="tno" data-kind="pickup"><b>🛍️</b><small>استلام ' +
        (o.etaAt ? timeStr(o.etaAt) : "فرع") + "</small></div>";
    }
    if (o.mode === "delivery") {
      return '<div class="tno" data-kind="delivery"><b>🛵</b><small>توصيل</small></div>';
    }
    return o.table
      ? '<div class="tno"><b>' + o.table + "</b><small>ترابيزة</small></div>"
      : '<div class="tno" data-none="1">بدون<br>ترابيزة</div>';
  }

  function cardHtml(o) {
    var items = (o.items || []).map(function (it) {
      return '<div class="item"><i>' + (it.qty || 1) + "×</i><span>" + esc(it.name) + "</span>" +
        (it.price != null ? "<em>" + it.price + " ج.م</em>" : "") + "</div>";
    }).join("");
    if (!items) items = '<div class="item"><span>' + esc((o.text || "").split("\n").slice(1, 3).join(" ")) + "</span></div>";

    var who = "";
    if (o.customer && (o.customer.name || o.customer.phone)) {
      who = '<div class="cust">👤 ' + esc(o.customer.name || "بدون اسم") +
        (o.customer.phone ? ' · <a href="tel:' + esc(o.customer.phone) + '">' + esc(o.customer.phone) + "</a>" : "") +
        (o.customer.address ? '<div class="cust__addr">📍 ' + esc(o.customer.address) + "</div>" : "") + "</div>";
    }

    var total = o.total != null ? '<div class="total">الإجمالي: <b>' + o.total + " ج.م</b></div>" : "";
    var note = o.note ? '<div class="total">ملاحظات: ' + esc(o.note) + "</div>" : "";

    var acts = "";
    if (o.status === "new") {
      acts = '<button class="btn btn--main" data-act="cooking" data-id="' + o.id + '">ابدأ التحضير</button>' +
             '<button class="btn btn--no" data-act="rejected" data-id="' + o.id + '">رفض</button>';
    } else if (o.status === "cooking") {
      acts = '<button class="btn btn--go" data-act="ready" data-id="' + o.id + '">جاهز</button>' +
             '<button class="btn btn--no" data-act="rejected" data-id="' + o.id + '">رفض</button>';
    } else if (o.status === "ready") {
      acts = o.mode === "delivery"
        ? '<button class="btn btn--main" data-act="out" data-id="' + o.id + '">خرج للتوصيل</button>'
        : '<button class="btn btn--go" data-act="done" data-id="' + o.id + '">تم التسليم</button>';
    } else if (o.status === "out") {
      acts = '<button class="btn btn--go" data-act="done" data-id="' + o.id + '">تم التسليم</button>';
    } else {
      acts = '<button class="btn" data-act="new" data-id="' + o.id + '">رجّعه كطلب جديد</button>';
    }

    return (
      '<article class="card" data-status="' + o.status + '">' +
      '<div class="card__top">' + kindBadge(o) +
      '<div class="card__meta"><b>' + o.id + "</b><span>" + timeStr(o.ts) + " · " + ago(o.ts) + "</span></div>" +
      '<span class="pill" data-s="' + o.status + '">' + (LABEL[o.status] || o.status) + "</span>" +
      (o.edited ? '<span class="pill" data-s="edited" title="اتعدّل">✏️ معدّل ' + timeStr(o.editedAt || o.ts) + "</span>" : "") +
      "</div>" +
      who +
      '<div class="items">' + items + "</div>" + total + note +
      "<details><summary>الرسالة زي ما وصلت</summary><pre>" + esc(o.text) + "</pre></details>" +
      '<div class="acts">' + acts + "</div>" +
      "</article>"
    );
  }

  function billGroups() {
    var groups = {};
    orders.forEach(function (o) {
      var k = o.billId || ("single-" + o.id);
      if (!groups[k]) groups[k] = { id: k, orders: [], ts: o.ts, closed: !!closedBills[k] };
      groups[k].orders.push(o);
      groups[k].ts = Math.min(groups[k].ts || o.ts, o.ts);
    });
    return Object.keys(groups).map(function (k) { return groups[k]; })
      .sort(function (a, b) { return (b.ts || 0) - (a.ts || 0); });
  }

  function billHtml(b, idx, sameKeyCount) {
    var total = b.orders.reduce(function (a, o) { return a + (o.total || 0); }, 0);
    var first = b.orders[0] || {};
    var who = first.mode === "pickup" ? "استلام من الفرع"
      : first.mode === "delivery" ? "توصيل"
      : first.table ? "ترابيزة " + first.table : "في المحل";
    var cust = first.customer && (first.customer.name || first.customer.phone)
      ? " · " + esc(first.customer.name || "") + (first.customer.phone ? " · " + esc(first.customer.phone) : "")
      : "";
    var addr = first.customer && first.customer.address
      ? '<div class="cust__addr">📍 ' + esc(first.customer.address) + "</div>" : "";
    var lines = b.orders.map(function (o) {
      return '<div class="bill__o"><span class="pill" data-s="' + o.status + '">' + (LABEL[o.status] || o.status) + "</span>" +
        "<b>" + o.id + "</b><em>" + (o.total || 0) + " ج.م</em></div>";
    }).join("");
    return '<article class="card bill" data-closed="' + (b.closed ? "1" : "0") + '">' +
      '<div class="card__top"><div class="tno" data-kind="bill"><b>🧾</b><small>فاتورة</small></div>' +
      '<div class="card__meta"><b>' + b.id + "</b><span>" + who + cust + " · " + timeStr(b.ts) + "</span>" + addr + "</div>" +
      (b.closed ? '<span class="pill" data-s="done">مقفولة</span>' : '<span class="pill" data-s="new">مفتوحة</span>') +
      (sameKeyCount > 1 ? '<span class="pill" data-s="edited">' + (idx + 1) + " من " + sameKeyCount + "</span>" : "") + "</div>" +
      '<div class="bill__orders">' + lines + "</div>" +
      '<div class="total">إجمالي الفاتورة: <b>' + total + " ج.م</b></div>" +
      '<div class="acts">' + (b.closed ? "" : '<button class="btn btn--go" data-close-bill="' + b.id + '">تصفية الفاتورة</button>') + "</div>" +
      "</article>";
  }

  function render() {
    var list = $("#list");
    var all = orders.slice().sort(function (a, b) { return (b.ts || 0) - (a.ts || 0); });

    var counts = { all: all.length, new: 0, cooking: 0, ready: 0, out: 0, done: 0, rejected: 0 };
    all.forEach(function (o) { counts[o.status] = (counts[o.status] || 0) + 1; });
    $$(".tab").forEach(function (t) {
      var b = t.querySelector("b");
      if (b) b.textContent = counts[t.getAttribute("data-f")] || 0;
    });

    if (filter === "bills") {
      var bills = billGroups();
      var keys = {};
      bills.forEach(function (b) {
        var f = b.orders[0] || {};
        var k = f.table ? "t" + f.table : (f.customer && f.customer.phone ? "p" + f.customer.phone : b.id);
        keys[k] = (keys[k] || 0) + 1;
      });
      list.innerHTML = bills.length ? bills.map(function (b) {
        var f = b.orders[0] || {};
        var k = f.table ? "t" + f.table : (f.customer && f.customer.phone ? "p" + f.customer.phone : b.id);
        return billHtml(b, 0, keys[k]);
      }).join("")
        : '<div class="empty"><span>🧾</span>مفيش فواتير لسه.</div>';
      $("#count").textContent = all.length + " طلب";
      $("#live").setAttribute("data-off", lastFetchOk === false ? "1" : "0");
      $("#liveTxt").textContent = lastFetchOk === false ? "الاتصال واقف" : "متصل";
      return;
    }
    var shown = filter === "all" ? all : all.filter(function (o) { return o.status === filter; });
    if (!shown.length) {
      list.innerHTML = '<div class="empty"><span>🍽️</span>' +
        (all.length ? "مفيش طلبات في الحالة دي." :
          "مفيش طلبات لسه.<br>أول ما حد يطلب (من ترابيزة أو توصيل أو استلام) هيظهر هنا لوحده.") + "</div>";
    } else {
      list.innerHTML = shown.map(cardHtml).join("");
    }
    $("#count").textContent = all.length + " طلب";
    $("#live").setAttribute("data-off", lastFetchOk === false ? "1" : "0");
    $("#liveTxt").textContent = lastFetchOk === false ? "الاتصال واقف" : "متصل";
  }

  /* ---------- الأحداث ---------- */
  document.addEventListener("click", function (e) {
    var cb = e.target.closest ? e.target.closest("[data-close-bill]") : null;
    if (cb) {
      var bid = cb.getAttribute("data-close-bill");
      var target = orders.filter(function (o) { return (o.billId || ("single-" + o.id)) === bid; })[0] || {};
      var siblings = billGroups().filter(function (b) {
        if (b.closed || b.id === bid) return false;
        var f = b.orders[0] || {};
        if (target.table && f.table) return f.table === target.table;
        if (target.customer && f.customer && target.customer.phone) return f.customer.phone === target.customer.phone;
        return false;
      });
      var msg = "تصفية الفاتورة " + bid + "؟ هتتقفل وتتثبت بإجماليها.";
      if (siblings.length) msg = "في " + siblings.length + " فاتورة تانية مفتوحة على نفس " +
        (target.table ? "الترابيزة" : "العميل") + ". متأكد إنك عايز تقفل الفاتورة دي بس؟";
      if (!window.confirm(msg)) return;
      var mine = orders.filter(function (o) { return (o.billId || ("single-" + o.id)) === bid; });
      publish({ v: 1, type: "bill.close", billId: bid, ts: Date.now() }).then(function () {
        var seq = Promise.resolve();
        mine.forEach(function (o) {
          seq = seq.then(function () { return setStatus(o.id, "done"); });
        });
        return seq;
      }).then(function () { tick(); });
      return;
    }
    var b = e.target.closest("[data-act]");
    if (!b) return;
    var id = b.getAttribute("data-id"), st = b.getAttribute("data-act");
    orders.forEach(function (o) { if (o.id === id) o.status = st; });
    render();
    setStatus(id, st).then(function (ok) { if (!ok) tick(); });
  });

  $$(".tab").forEach(function (t) {
    t.addEventListener("click", function () {
      filter = t.getAttribute("data-f");
      $$(".tab").forEach(function (x) { x.setAttribute("aria-pressed", x === t ? "true" : "false"); });
      render();
    });
  });

  $("#refresh").addEventListener("click", tick);

  var clearBtn = $("#clearAll");
  if (clearBtn) clearBtn.addEventListener("click", function () {
    if (!window.confirm("متأكد إنك عايز تمسح كل الطلبات من اللوحة؟ الخطوة دي بتخفي كل الطلبات القديمة.")) return;
    publish({ v: 1, type: "reset", ts: Date.now() }).then(function () {
      orders = [];
      knownIds = {};
      render();
      tick();
    });
  });

  document.addEventListener("click", function once() {
    try { if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) {}
    document.removeEventListener("click", once);
  });

  function tick() {
    return fetchEvents().then(function (evs) {
      var list = fold(evs);
      var fresh = [];
      if (knownIds === null) {
        knownIds = {};
        list.forEach(function (o) { knownIds[o.id] = true; });
      } else {
        list.forEach(function (o) { if (!knownIds[o.id]) { knownIds[o.id] = true; fresh.push(o); } });
      }
      orders = list;
      if (fresh.length) alertNew(fresh.length);
      render();
    });
  }

  render();
  tick();
  setInterval(tick, CFG.pollMs);
  setInterval(render, 30000);
})();
