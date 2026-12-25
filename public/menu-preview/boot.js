/* يحمّل بيانات المنيو (data.json) الأول، وبعدين يشغّل التطبيق.
   كده كل الأسعار والأصناف بتتغير من غير ما نلمس الكود. */
(function () {
  var CART_KEY = 'almenu.preview.cart';
  var p = location.pathname;
  p = p.replace(/index\.html?$/i, '');
  p = p.replace(/\/(info|qr)\/$/i, '/');
  p = p.replace(/\/+$/, '');
  document.documentElement.setAttribute('data-base', p);

  var root = document.getElementById('root');

  function fail() {
    if (!root) return;
    root.innerHTML =
      '<div style="max-width:520px;margin:48px auto;padding:22px;border:1px solid #e7ddcb;' +
      'border-radius:16px;background:#fbf5ea;color:#17110e;font:15px/1.8 Cairo,Tahoma,sans-serif;text-align:center">' +
      'مش قادر أحمّل بيانات المنيو دلوقتي.<br>جرّب تحديث الصفحة، ولو المشكلة كملت كلّمنا.</div>';
  }

  function money(n) {
    return (Number(n) || 0) + ' ج.م';
  }

  function quote(names) {
    return names.map(function (n) { return '«' + n + '»'; }).join(' و');
  }

  /* رسالة مرة واحدة: بتربط السلة بالمنيو الحالي */
  function showNotice(removed, repriced) {
    if (!removed.length && !repriced.length) return;
    var box = document.createElement('div');
    box.setAttribute('role', 'status');
    box.setAttribute('dir', 'rtl');
    box.style.cssText =
      'position:fixed;inset-inline:10px;bottom:14px;z-index:9999;max-width:420px;margin:0 auto;' +
      'background:#fffdf8;border:1px solid #e7ddcb;border-right:4px solid #7a2a1d;border-radius:14px;' +
      'box-shadow:0 10px 28px rgba(23,17,14,.18);padding:12px 14px;' +
      'font:14px/1.65 Cairo,Tahoma,"Segoe UI",sans-serif;color:#17110e;text-align:right';

    var html = '<div style="display:flex;gap:10px;align-items:flex-start">';
    html += '<div style="flex:1;min-width:0">';
    if (removed.length) {
      html += '<div style="font-weight:700;margin-bottom:2px">' +
        (removed.length === 1
          ? quote(removed) + ' مبقاش متاح واتشال من طلبك.'
          : quote(removed) + ' مبقوش متاحين واتشالوا من طلبك.') +
        '</div>';
    }
    if (repriced.length) {
      html += '<div style="font-size:13px;color:#5f5148">' +
        'اتحدّث سعر ' + repriced.map(function (r) { return quote([r.name]) + ' لـ ' + money(r.price); }).join('، ') +
        ' زي ما هو في المنيو.</div>';
    }
    html += '</div>';
    html += '<button type="button" aria-label="إغلاق" style="border:1px solid #e7ddcb;background:#fbf5ea;' +
      'color:#5f5148;border-radius:9px;width:30px;height:30px;font:16px/1 Cairo,sans-serif;cursor:pointer;flex:0 0 auto">&times;</button>';
    html += '</div>';
    box.innerHTML = html;

    function close() {
      if (box.parentNode) box.parentNode.removeChild(box);
    }
    box.querySelector('button').addEventListener('click', close);
    setTimeout(close, 9000);
    document.body.appendChild(box);
  }

  /* أي صنف اتشال من المنيو أو اتوقف يتشال من السلة، وأي سعر اتغير يتحدّث */
  function reconcileCart(d) {
    var raw;
    try { raw = localStorage.getItem(CART_KEY); } catch (e) { return; }
    if (!raw) return;
    var cart;
    try { cart = JSON.parse(raw); } catch (e) { return; }
    if (!cart || !cart.length || !Array.isArray(cart)) return;

    var live = {};
    (d.items || []).forEach(function (it) { if (it && !it.hidden) live[it.id] = it; });

    var removed = [], repriced = [], kept = [];
    cart.forEach(function (line) {
      if (!line) return;
      var it = live[line.id];
      if (!it) { removed.push(line.name || line.id); return; }
      /* لو الصنف عليه اختيار (حجم/إضافة) بنحافظ على الفرق ونحدّث السعر الأساسي بس */
      var extra = null;
      if (line.base != null) extra = Number(line.unit) - Number(line.base);
      else if (!line.option) extra = 0;
      if (extra != null) {
        var target = Number(it.price) + extra;
        if (Number(line.unit) !== target) {
          repriced.push({ name: it.name, price: target });
          line.unit = target;
        }
      }
      line.base = it.price;
      line.name = it.name;
      kept.push(line);
    });

    if (!removed.length && !repriced.length) return;
    try { localStorage.setItem(CART_KEY, JSON.stringify(kept)); } catch (e) {}
    showNotice(removed, repriced);
  }

  fetch(p + '/data.json', { cache: 'no-store' })
    .then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    })
    .then(function (d) {
      if (!d || !d.sections || !d.sections.length) throw new Error('bad data');
      window.__MENU_DATA__ = d;
      try { reconcileCart(d); } catch (e) {}
      var s = document.createElement('script');
      s.src = p + '/main.js';
      s.onerror = fail;
      document.body.appendChild(s);
    })
    .catch(fail);
})();
