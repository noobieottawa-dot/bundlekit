// @ts-check

/**
 * @typedef {import("../generated/api").InputQuery} InputQuery
 * @typedef {import("../generated/api").FunctionResult} FunctionResult
 */

export default /**
 * @param {InputQuery} input
 * @returns {FunctionResult}
 */
(input) => {
  const discountNode = input.discountNode;
  if (!discountNode || !discountNode.metafield) {
    return { discounts: [], discountApplicationStrategy: "FIRST" };
  }
  let config = {};
  try {
    config = JSON.parse(discountNode.metafield.value || "{}");
  } catch {
    return { discounts: [], discountApplicationStrategy: "FIRST" };
  }
  const percentage = Number(config.percentage) || 0;
  if (!percentage || percentage < 1 || percentage > 90) {
    return { discounts: [], discountApplicationStrategy: "FIRST" };
  }
  const handles = Array.isArray(config.handles) ? config.handles : [];
  const productIds = Array.isArray(config.productIds) ? config.productIds : [];
  const bundleType = config.bundleType === "mix_match" ? "mix_match" : "fixed";
  const minItems = Number(config.minItems) || handles.length || productIds.length;
  if (handles.length < 2 && productIds.length < 2) {
    return { discounts: [], discountApplicationStrategy: "FIRST" };
  }
  const poolLines = [];
  for (const line of input.cart.lines) {
    const prod = line.merchandise?.product;
    const handle = prod?.handle || "";
    const pid = prod?.id || "";
    let inBundle = false;
    if (handles.length && handle && handles.includes(handle)) inBundle = true;
    if (productIds.length && pid && productIds.includes(pid)) inBundle = true;
    if (inBundle) {
      poolLines.push({ line, handle: handle || pid, qty: line.quantity, price: Number(line.cost?.totalAmount?.amount || 0) });
    }
  }
  if (!poolLines.length) {
    return { discounts: [], discountApplicationStrategy: "FIRST" };
  }
  const targets = [];
  if (bundleType === "mix_match") {
    const distinct = new Set(poolLines.map((p) => p.handle)).size;
    if (distinct < minItems) {
      return { discounts: [], discountApplicationStrategy: "FIRST" };
    }
    const totalQty = poolLines.reduce((s, p) => s + p.qty, 0);
    const sets = Math.floor(totalQty / minItems);
    if (sets < 1) {
      return { discounts: [], discountApplicationStrategy: "FIRST" };
    }
    let toDiscount = sets * minItems;
    const sorted = [...poolLines].sort((a, b) => {
      const pa = a.qty ? a.price / a.qty : 0;
      const pb = b.qty ? b.price / b.qty : 0;
      return pa - pb;
    });
    for (const p of sorted) {
      if (toDiscount <= 0) break;
      const q = Math.min(p.qty, toDiscount);
      if (q > 0) {
        targets.push({ cartLine: { id: p.line.id, quantity: q } });
        toDiscount -= q;
      }
    }
  } else {
    const byHandle = new Map();
    for (const p of poolLines) {
      byHandle.set(p.handle, (byHandle.get(p.handle) || 0) + p.qty);
    }
    const needed = handles.length ? handles : productIds;
    let packs = Infinity;
    for (const h of needed) {
      const q = byHandle.get(h) || 0;
      if (q === 0) { packs = 0; break; }
      if (q < packs) packs = q;
    }
    if (!packs || packs === Infinity || packs < 1) {
      return { discounts: [], discountApplicationStrategy: "FIRST" };
    }
    for (const p of poolLines) {
      const q = Math.min(p.qty, packs);
      if (q > 0) {
        targets.push({ cartLine: { id: p.line.id, quantity: q } });
      }
    }
  }
  if (!targets.length) {
    return { discounts: [], discountApplicationStrategy: "FIRST" };
  }
  return {
    discounts: [
      {
        targets,
        value: { percentage: { value: String(percentage) } },
        message: bundleType === "mix_match" ? `Mix & Match -${percentage}%` : `Bundle -${percentage}%`,
      },
    ],
    discountApplicationStrategy: "FIRST",
  };
};
