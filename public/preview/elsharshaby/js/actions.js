/* أفعال متكررة: الإضافة للسلة والتنقل */

import { api } from './api.js';
import { toast } from './util.js';
import { flyToCart, bumpCart } from './motion.js';

/** يضيف منتج للسلة بالسعر الجاهز من طبقة البيانات */
export async function addToCart(productId, selection, qty = 1, fromEl = null) {
  const q = await api.quote(productId, selection);
  if (q.priceOnRequest) {
    location.hash = `#/custom?product=${encodeURIComponent(q.slug)}`;
    return null;
  }
  const product = await api.getProductById(productId);
  api.cart.add({
    productId,
    slug: product.slug,
    name: product.name,
    image: product.images[0],
    selection: q.selected,
    unit: q.unit,
    lines: q.lines,
    hasCustomSize: q.hasCustomSize,
    qty,
  });
  flyToCart(fromEl);
  bumpCart();
  toast(`اتضاف للسلة — ${product.name}`);
  return q;
}

export function selectionSummary(item) {
  const parts = Object.values(item.selection || {})
    .filter((v) => v && !v.custom)
    .map((v) => v.label);
  return parts.join(' · ');
}

export function go(path) {
  location.hash = path.startsWith('#') ? path : `#${path}`;
}
