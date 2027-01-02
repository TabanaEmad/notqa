(function(){
  // ---------- provenienza della visita (utm, referrer, pagina d'arrivo) ----------
  try {
    var qs = new URLSearchParams(location.search);
    var keys = ['utm_source','utm_medium','utm_campaign','utm_content','utm_term'];
    var found = {};
    keys.forEach(function(k){ if (qs.get(k)) found[k] = qs.get(k); });
    var saved = {};
    try { saved = JSON.parse(document.cookie.replace(/(?:^|.*;\s*)attr=([^;]*).*$|^.*$/, '$1') || '{}') || {}; } catch (e) { saved = {}; }
    var attr = saved;
    if (found.utm_source || found.utm_medium || found.utm_campaign) {
      attr = found;
      attr.referrer = document.referrer || '';
      attr.landing = location.pathname + (qs.toString() ? '' : '');
      var d = new Date(); d.setTime(d.getTime() + 30*864e5);
      document.cookie = 'attr=' + encodeURIComponent(JSON.stringify(attr)) + ';path=/;expires=' + d.toUTCString() + ';samesite=lax';
    } else if (!saved.landing && document.referrer && document.referrer.indexOf(location.host) === -1) {
      attr = { referrer: document.referrer, landing: location.pathname };
      var d2 = new Date(); d2.setTime(d2.getTime() + 30*864e5);
      document.cookie = 'attr=' + encodeURIComponent(JSON.stringify(attr)) + ';path=/;expires=' + d2.toUTCString() + ';samesite=lax';
    }
    var holder = document.getElementById('f-attr');
    if (holder) holder.value = JSON.stringify(attr || {});
    var forms = document.querySelectorAll('form[action="/richiesta"]');
    forms.forEach(function(f){
      var h = document.getElementById('f-attr') || document.createElement('input');
      if (!h.id) { h.type = 'hidden'; h.name = 'attr'; h.id = 'f-attr'; f.appendChild(h); }
      h.value = JSON.stringify(attr || {});
    });
  } catch (e) {}
  // ---------- eventi semplici ----------
  window.instinctEvent = function(name, meta){
    try {
      fetch('/api/evento', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: name, meta: meta || '', path: location.pathname }) });
    } catch (e) {}
  };
  document.querySelectorAll('[data-event]').forEach(function(el){
    el.addEventListener('click', function(){ window.instinctEvent(el.getAttribute('data-event')); });
  });
  var burger = document.getElementById('burger');
  var nav = document.getElementById('nav');
  if (burger && nav) {
    burger.addEventListener('click', function(){
      var open = nav.classList.toggle('open');
      burger.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    nav.addEventListener('click', function(e){
      if (e.target.tagName === 'A') { nav.classList.remove('open'); burger.setAttribute('aria-expanded','false'); }
    });
  }
  // pacchetto preselezionato dal pulsante della card
  document.querySelectorAll('[data-package]').forEach(function(btn){
    btn.addEventListener('click', function(){
      var sel = document.getElementById('f-package');
      if (sel) { sel.value = btn.getAttribute('data-package'); }
    });
  });
  // numeri animati nella banda statistiche
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!reduce && 'IntersectionObserver' in window) {
    var obs = new IntersectionObserver(function(entries){
      entries.forEach(function(en){
        if (!en.isIntersecting) return;
        var el = en.target, target = parseInt(el.getAttribute('data-count'), 10) || 0;
        var start = performance.now(), dur = 1100;
        function step(now){
          var p = Math.min(1, (now - start) / dur);
          var val = Math.round(target * (1 - Math.pow(1 - p, 3)));
          el.textContent = val.toLocaleString(document.documentElement.lang === 'ar' ? 'en-US' : 'it-IT');
          if (p < 1) requestAnimationFrame(step);
        }
        requestAnimationFrame(step);
        obs.unobserve(el);
      });
    }, { threshold: 0.4 });
    document.querySelectorAll('[data-count]').forEach(function(el){ obs.observe(el); });
  }
})();
(function(){
  var bar = document.getElementById('cookieBar');
  var ok = document.getElementById('cookieOk');
  if (!bar) return;
  var no = document.getElementById('cookieNo');
  var decided = document.cookie.split('; ').some(function(c){ return c.indexOf('ck-ok=1') === 0 || c.indexOf('ck-no=1') === 0; });
  if (!decided) { bar.hidden = false; document.body.classList.add('has-cookie-bar'); }
  function close(value){
    var d = new Date(); d.setTime(d.getTime() + 365*24*3600*1000);
    document.cookie = value + '=1; expires=' + d.toUTCString() + '; path=/; SameSite=Lax';
    bar.hidden = true;
    document.body.classList.remove('has-cookie-bar');
  }
  if (ok) ok.addEventListener('click', function(){ close('ck-ok'); });
  if (no) no.addEventListener('click', function(){ close('ck-no'); });
})();
function parseItDate(v) {
  var m = String(v || '').trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return '';
  var d = parseInt(m[1], 10), mo = parseInt(m[2], 10), y = parseInt(m[3], 10);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return '';
  var dt = new Date(y, mo - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return '';
  return y + '-' + ('0' + mo).slice(-2) + '-' + ('0' + d).slice(-2);
}
(function(){
  var disp = document.getElementById('f-date'), iso = document.getElementById('f-date-iso');
  if (disp && iso) {
    var sync = function(){
      var v = parseItDate(disp.value);
      iso.value = v;
      disp.setCustomValidity(disp.value && !v ? 'Data non valida: usa gg/mm/aaaa' : '');
    };
    disp.addEventListener('input', sync);
    disp.addEventListener('blur', function(){
      var v = parseItDate(disp.value);
      if (v) { var p = v.split('-'); disp.value = p[2] + '/' + p[1] + '/' + p[0]; iso.value = v; }
      sync();
    });
    var form = document.getElementById('reqForm');
    if (form) form.addEventListener('submit', sync);
  }
})();
(function(){
  document.querySelectorAll('.cal-day.free, .nf-day').forEach(function(btn){
    btn.addEventListener('click', function(){
      var iso = btn.getAttribute('data-date');
      var input = document.getElementById('f-date');
      var hidden = document.getElementById('f-date-iso');
      if (input) { var p = iso.split('-'); input.value = p[2] + '/' + p[1] + '/' + p[0]; }
      if (hidden) { hidden.value = iso; }
      var sec = document.getElementById('richiesta');
      if (sec) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
      btn.classList.add('picked');
    });
  });
})();
(function(){
  var form = document.getElementById('reqForm');
  if (!form) return;
  var s1 = form.querySelector('[data-step="1"]'), s2 = form.querySelector('[data-step="2"]');
  var stp = document.querySelectorAll('.stepper .stp');
  var label = document.getElementById('stepperLabel');
  function show(n){
    if (n === 1) { s1.hidden = false; s2.hidden = true; } else { s1.hidden = true; s2.hidden = false; }
    stp.forEach(function(el){ el.classList.toggle('active', el.getAttribute('data-stp') === String(n)); });
    if (label) label.textContent = n === 1 ? label.getAttribute('data-step1') : label.getAttribute('data-step2');
  }
  var next = document.getElementById('toStep2'), back = document.getElementById('backStep1');
  if (next) next.addEventListener('click', function(){ show(2); var f = document.getElementById('f-name'); if (f) f.focus(); });
  if (back) back.addEventListener('click', function(){ show(1); });
})();
