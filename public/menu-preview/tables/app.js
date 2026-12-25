/* أكواد QR للترابيزات — لقمة */
(function () {
  "use strict";
  var T = window.TBL || { tables: 12 };
  var grid = document.getElementById("grid");
  var baseEl = document.getElementById("base");
  var countEl = document.getElementById("count");

  function baseUrl() {
    // نفس المسار اللي الصفحة شغالة عليه (اللي فيه طبقة الترابيزات فعلاً)
    return new URL("../", location.href).href;
  }

  function render() {
    var n = T.tables;
    var base = baseUrl();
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
    countEl.textContent = n + " ترابيزة";
    baseEl.textContent = base.replace(/^https?:\/\//, "");
  }

  document.getElementById("print").addEventListener("click", function () { window.print(); });
  render();
})();
