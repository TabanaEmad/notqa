/* عزل المعاينة: مفيش أثر على منيو لقمة الحقيقي */
(function () {
  try {
    if (!sessionStorage.getItem("tbl.preview.session")) {
      localStorage.removeItem("almenu.preview.cart");
      sessionStorage.setItem("tbl.preview.session", String(Date.now()));
    }
    localStorage.removeItem("tbl.table.v1");
    localStorage.removeItem("tbl.order.v1");
  } catch (e) {}
})();
