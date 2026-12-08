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
    const byHandle = new Map();
    for (const p of poolLines) {
      if (!byHandle.has(p.handle)) byHandle.set(p.handle, []);
      byHandle.get(p.handle).push(p);
    }
    const distinctList = [];
    for (const [handle, lines] of byHandle) {
      const qty = lines.reduce((s, l) => s + l.qty, 0);
      const totalPrice = lines.reduce((s, l) => s + l.price, 0);
      const unitPrice = qty ? totalPrice / qty : 0;
      distinctList.push({ handle, lines, qty, unitPrice });
    }
    if (distinctList.length < minItems) {
      return { discounts: [], discountApplicationStrategy: "FIRST" };
    }
    let packs = 0;
    for (let p = 1; p <= 100; p++) {
      let slots = 0;
      for (const d of distinctList) slots += Math.min(d.qty, p);
      if (slots >= p * minItems) packs = p;
      else break;
    }
    if (packs < 1) {
      return { discounts: [], discountApplicationStrategy: "FIRST" };
    }
    const sorted = [...distinctList].sort((a, b) => a.unitPrice - b.unitPrice);
    let toDiscount = packs * minItems;
    for (const d of sorted) {
      if (toDiscount <= 0) break;
      const q = Math.min(d.qty, packs, toDiscount);
      if (q <= 0) continue;
      let left = q;
      for (const l of d.lines) {
        if (left <= 0) break;
        const take = Math.min(l.qty, left);
        if (take > 0) {
          targets.push({ cartLine: { id: l.line.id, quantity: take } });
          left -= take;
        }
      }
      toDiscount -= q;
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
