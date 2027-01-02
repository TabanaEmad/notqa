// Le date nel pannello si scrivono all'italiana (gg/mm/aaaa) anche se il browser
// è in inglese: il campo resta un testo e al momento dell'invio torna in formato ISO.
(function () {
  var SEL = 'input[type="date"]';
  function toIt(iso) { if (!iso) return ''; var p = iso.split('-'); return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : iso; }
  function toIso(it) {
    var m = String(it || '').trim().match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4})$/);
    if (!m) return null;
    var d = parseInt(m[1], 10), mo = parseInt(m[2], 10), y = m[3];
    if (d < 1 || d > 31 || mo < 1 || mo > 12) return null;
    return y + '-' + String(mo).padStart(2, '0') + '-' + String(d).padStart(2, '0');
  }
  function convert(inp) {
    if (inp.dataset.dateIt === '1') return;
    inp.dataset.dateIt = '1';
    var iso = inp.value;
    inp.type = 'text';
    inp.setAttribute('inputmode', 'numeric');
    inp.setAttribute('placeholder', 'gg/mm/aaaa');
    inp.setAttribute('autocomplete', 'off');
    inp.value = toIt(iso);
    inp.addEventListener('blur', function () {
      var v = inp.value.trim();
      if (!v) return;
      var back = toIso(v);
      if (back) inp.value = toIt(back);
    });
  }
  function prepForm(form) {
    if (form.dataset.datePrep === '1') return;
    form.dataset.datePrep = '1';
    form.addEventListener('submit', function (e) {
      var fields = form.querySelectorAll('[data-date-it="1"]');
      var bad = null;
      for (var i = 0; i < fields.length; i++) {
        var f = fields[i];
        var raw = f.value.trim();
        if (!raw) { f.value = ''; continue; }
        var iso = toIso(raw);
        if (!iso) { bad = f; break; }
        f.value = iso;
      }
      if (bad) {
        e.preventDefault();
        bad.focus();
        bad.style.borderColor = '#b23b3b';
        alert('Data non valida: usa il formato gg/mm/aaaa (es. 12/09/2027).');
      }
    });
  }
  function init() {
    document.querySelectorAll(SEL).forEach(convert);
    document.querySelectorAll('[data-date-it="1"]').forEach(function (f) {
      var form = f.form;
      if (form) prepForm(form);
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
