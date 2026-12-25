/* أكواد QR للترابيزات — الطبلية */
(function () {
  "use strict";

  var grid = document.getElementById("grid");
  var countEl = document.getElementById("count");
  var baseEl = document.getElementById("base");

  function render() {
    var n = Math.max(1, Math.min(40, parseInt(countEl.value || "12", 10) || 12));
    var base = baseEl.value;
    var out = "";
    for (var i = 1; i <= n; i++) {
      var url = base + "?t=" + i;
      var qr = qrcode(0, "M");
      qr.addData(url);
      qr.make();
      var svg = qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
      out +=
        '<div class="qcard">' +
        '<span class="qcard__no"><b>' + i + "</b><small>ترابيزة</small></span>" +
        svg +
        '<span class="qcard__hint">امسح الكود واطلب من موبايلك</span>' +
        '<span class="qcard__url">' + url.replace(/^https?:\/\//, "") + "</span>" +
        "</div>";
    }
    grid.innerHTML = out;
  }

  countEl.addEventListener("change", render);
  baseEl.addEventListener("change", render);
  document.getElementById("print").addEventListener("click", function () { window.print(); });

  render();
})();
