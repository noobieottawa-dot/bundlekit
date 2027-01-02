/**
 * @typedef {import("../generated/api").CartInput} RunInput
 * @typedef {import("../generated/api").CartLinesDiscountsGenerateRunResult} CartLinesDiscountsGenerateRunResult
 */

const NO_DISCOUNT = { operations: [] };

export function cartLinesDiscountsGenerateRun(input) {
  const raw = input.discount?.metafield?.value;
  if (!raw) return NO_DISCOUNT;
  let config;
  try {
    config = JSON.parse(raw);
  } catch {
    return NO_DISCOUNT;
  }
  const { productIds, percentage } = config;
 const bundleType = ["mix_match", "quantity", "buy_x_get_y", "upsell"].includes(config.bundleType) ? config.bundleType : "fixed";
    const giftProductIds = Array.isArray(config.giftProductIds) ? config.giftProductIds : [];
  const buyQuantity = Number(config.buyQuantity) || 0;
  const getQuantity = Number(config.getQuantity) || 0;
  const giftDiscountType = ["fixed_amount", "fixed_price"].includes(config.giftDiscountType) ? config.giftDiscountType : "percentage";
  const discountType = ["fixed_amount", "fixed_price"].includes(config.discountType) ? config.discountType : "percentage";
  const valid =
    Array.isArray(productIds) &&
        productIds.length >= (bundleType === "quantity" || bundleType === "buy_x_get_y" ? 1 : 2) &&
        typeof percentage === "number" &&
     (bundleType === "quantity" ? true : bundleType === "buy_x_get_y" && giftDiscountType === "fixed_price" ? percentage >= 0 : bundleType === "buy_x_get_y" && giftDiscountType === "fixed_amount" ? percentage > 0 : bundleType !== "buy_x_get_y" && discountType === "fixed_price" ? percentage >= 0 : bundleType !== "buy_x_get_y" && discountType === "fixed_amount" ? percentage > 0 : percentage > 0 && percentage <= 100);
    if (bundleType === "buy_x_get_y" && (!giftProductIds.length || buyQuantity < 1 || getQuantity < 1)) return NO_DISCOUNT;
  if (!valid) return NO_DISCOUNT;
  const lines = [];
  for (const line of input.cart.lines) {
    if (line.merchandise.__typename !== "ProductVariant") continue;
    const productId = line.merchandise.product.id;
        if (config.title && line.attribute?.value!==config.title) continue; if (productIds.includes(productId) || (bundleType === "buy_x_get_y" && giftProductIds.includes(productId))) {
      lines.push({
        id: line.id,
        productId,
        quantity: line.quantity,
        price: Number(line.cost?.amountPerQuantity?.amount ?? 0),
        role: line.roleAttribute?.value,
      });
    }
  }
   let appliedPercentage = percentage; let appliedDiscountType = discountType; let appliedTierQuantity = 0;
  let targets;
let giftTargetPrices = [];
  if (bundleType === "quantity") {
        const tiers = Array.isArray(config.tiers) ? config.tiers : [];
    const candidates = quantityCandidates(lines, tiers);
    if (!candidates) return NO_DISCOUNT;
    return {
      operations: [
        {
          productDiscountsAdd: {
            selectionStrategy: "ALL",
            candidates,
          },
        },
      ],
    };
  } else if (bundleType === "mix_match") {
    targets = mixMatchTargets(lines, config.minItems);
    } else if (bundleType === "buy_x_get_y") {
    let buyOnly = 0, giftOnly = 0, bothQty = 0;
    for (const l of lines) {
      const isBuy = productIds.includes(l.productId);
      const isGift = giftProductIds.includes(l.productId);
      if (isBuy && isGift) bothQty += l.quantity;
      else if (isBuy) buyOnly += l.quantity;
      else if (isGift) giftOnly += l.quantity;
    }
    const packs = Math.min(
      Math.floor((buyOnly + bothQty) / buyQuantity),
      Math.floor((giftOnly + bothQty) / getQuantity),
      Math.floor((buyOnly + giftOnly + bothQty) / (buyQuantity + getQuantity))
    );
    let giftLeft = packs * getQuantity;
    targets = [];
    giftTargetPrices = [];
    const giftLines = [
      ...lines.filter((l) => giftProductIds.includes(l.productId) && !productIds.includes(l.productId)),
      ...lines.filter((l) => giftProductIds.includes(l.productId) && productIds.includes(l.productId)),
    ];
    for (const l of giftLines) {
      if (giftLeft <= 0) break;
      const q = Math.min(l.quantity, giftLeft);
      targets.push({ cartLine: { id: l.id, quantity: q } });
      giftTargetPrices.push(l.price);
      giftLeft -= q;
    }
  } else if (bundleType === "upsell") {
  targets = lines.filter((l) => l.role === "upsell").map((l) => ({ cartLine: { id: l.id, quantity: l.quantity } }));
} else {
  targets = fixedTargets(lines, productIds);
  }
  if (!targets.length) return NO_DISCOUNT;
  const packCount = bundleType === "upsell" ? (appliedDiscountType === "fixed_price" ? targets.reduce((sum, t) => sum + t.cartLine.quantity, 0) : 1) : bundleType === "mix_match" ? Math.max(1, Math.floor(targets.reduce((sum, t) => sum + t.cartLine.quantity, 0) / Math.max(1, Number(config.minItems) || 1))) : bundleType === "quantity" ? Math.max(1, Math.floor(targets.reduce((sum, t) => sum + t.cartLine.quantity, 0) / Math.max(1, appliedTierQuantity))) : Math.max(1, Math.min(...targets.map((t) => t.cartLine.quantity)));
  if (bundleType === "quantity" && appliedDiscountType === "fixed_price") { let left = packCount * appliedTierQuantity; targets = targets.map((t) => { const q = Math.min(t.cartLine.quantity, left); left -= q; return { cartLine: { id: t.cartLine.id, quantity: q } }; }).filter((t) => t.cartLine.quantity > 0); } const targetSubtotal = targets.reduce((sum, t) => { const l = lines.find((x) => x.id === t.cartLine.id); return sum + (l ? l.price * t.cartLine.quantity : 0); }, 0);
  const discountCandidates =
  bundleType === "buy_x_get_y" && giftDiscountType === "fixed_amount"
    ? targets.map((t, i) => ({
        message: `Pack -$${percentage}`,
        targets: [t],
        value: { fixedAmount: { amount: Math.min(percentage, giftTargetPrices[i] || percentage).toFixed(2), appliesToEachItem: true } },
      }))
    : bundleType === "buy_x_get_y" && giftDiscountType === "fixed_price"
      ? targets.map((t, i) => ({
          message: `Pack gift at $${percentage}`,
          targets: [t],
          value: { fixedAmount: { amount: Math.max(0, (giftTargetPrices[i] || 0) - percentage).toFixed(2), appliesToEachItem: true } },
        })).filter((c) => Number(c.value.fixedAmount.amount) > 0)
      : bundleType !== "buy_x_get_y" && appliedDiscountType === "fixed_amount"
? [{ message: `Pack -$${appliedPercentage}`, targets, value: { fixedAmount: { amount: Math.min(appliedPercentage * packCount, targetSubtotal).toFixed(2), appliesToEachItem: false } } }]
: bundleType !== "buy_x_get_y" && appliedDiscountType === "fixed_price"
? [{ message: `Pack fixed price $${appliedPercentage}`, targets, value: { fixedAmount: { amount: Math.max(0, targetSubtotal - appliedPercentage * packCount).toFixed(2), appliesToEachItem: false } } }].filter((c) => Number(c.value.fixedAmount.amount) > 0)
: [{ message: `Pack -${appliedPercentage}%`, targets, value: { percentage: { value: appliedPercentage } } }];
if (!discountCandidates.length) return NO_DISCOUNT;
  return {
    operations: [
      {
        productDiscountsAdd: {
          candidates: discountCandidates,
          selectionStrategy: "ALL",
        },
      },
    ],
  };
}

function quantityCandidates(lines, tiers) {
  const units = [];
  for (const l of lines) {
    for (let i = 0; i < l.quantity; i++) units.push(l);
  }
  units.sort((a, b) => b.price - a.price);
  const clean = tiers
    .map((t) => ({
      quantity: Number(t.quantity) || 0,
      value: Number(t.percentage) || 0,
      type: ["fixed_amount", "fixed_price"].includes(t.discountType)
        ? t.discountType
        : "percentage",
    }))
    .filter((t) => t.quantity > 0 && t.value >= 0 && (t.type !== "percentage" || (t.value > 0 && t.value <= 90)));
  if (!clean.length) return null;
  const best = Array(units.length + 1).fill(null);
  best[0] = { discount: 0, groups: [] };
  for (let used = 0; used < units.length; used++) {
    if (!best[used]) continue;
    if (!best[used + 1] || best[used].discount > best[used + 1].discount) {
      best[used + 1] = best[used];
    }
    for (const tier of clean) {
      const sizes = tier.type === "percentage"
        ? Array.from({ length: units.length - used - tier.quantity + 1 }, (_, i) => tier.quantity + i)
        : [tier.quantity];
      for (const size of sizes) {
        const next = used + size;
        if (next > units.length) continue;
        const subtotal = units.slice(used, next).reduce((s, l) => s + l.price, 0);
        const discount = tier.type === "percentage"
          ? subtotal * tier.value / 100
          : tier.type === "fixed_amount"
            ? Math.min(tier.value, subtotal)
            : Math.max(0, subtotal - tier.value);
        const total = best[used].discount + discount;
        if (!best[next] || total > best[next].discount) {
          best[next] = { discount: total, groups: [...best[used].groups, { tier, start: used, size, subtotal }] };
        }
      }
    }
  }
  const result = best[units.length];
  if (!result || !result.groups.length || result.discount <= 0) return null;
  return result.groups.map((g) => {
    const map = new Map();
    for (const l of units.slice(g.start, g.start + g.size)) {
      map.set(l.id, (map.get(l.id) || 0) + 1);
    }
    const targets = [...map].map(([id, quantity]) => ({ cartLine: { id, quantity } }));
    if (g.tier.type === "percentage") {
      return { message: `Pack -${g.tier.value}%`, targets, value: { percentage: { value: g.tier.value } } };
    }
    const amount = g.tier.type === "fixed_amount"
      ? Math.min(g.tier.value, g.subtotal)
      : Math.max(0, g.subtotal - g.tier.value);
    const message = g.tier.type === "fixed_amount" ? `Pack -$${g.tier.value}` : `Pack fixed price $${g.tier.value}`;
    return { message, targets, value: { fixedAmount: { amount: amount.toFixed(2), appliesToEachItem: false } } };
  }).filter((c) => !c.value.fixedAmount || Number(c.value.fixedAmount.amount) > 0);
}
function fixedTargets(lines, productIds) {
  const totals = new Map();
  for (const l of lines) {
    totals.set(l.productId, (totals.get(l.productId) || 0) + l.quantity);
  }
  let packs = Infinity;
  for (const id of productIds) {
    packs = Math.min(packs, totals.get(id) || 0);
  }
  if (!Number.isFinite(packs) || packs < 1) return [];
  const targets = [];
  for (const id of productIds) {
    let remaining = packs;
    for (const l of lines) {
      if (l.productId !== id || remaining <= 0) continue;
      const take = Math.min(l.quantity, remaining);
     targets.push({ cartLine: { id: l.id, quantity: take } });
      remaining -= take;
    }
  }
  return targets;
}

function mixMatchTargets(lines, minItems) {
  const n = Number(minItems);
  if (!Number.isInteger(n) || n < 2) return [];
  const byProduct = new Map();
  for (const l of lines) {
    if (!byProduct.has(l.productId)) byProduct.set(l.productId, []);
    byProduct.get(l.productId).push(l);
  }
  const groups = [];
  for (const [productId, productLines] of byProduct) {
    productLines.sort((a, b) => a.price - b.price);
    groups.push({
      productId,
      lines: productLines,
      quantity: productLines.reduce((sum, l) => sum + l.quantity, 0),
      price: productLines[0].price,
    });
  }
  if (groups.length < n) return [];
  const totalUnits = groups.reduce((sum, g) => sum + g.quantity, 0);
  let packs = 0;
  for (let k = 1; k <= Math.floor(totalUnits / n); k++) {
    const usable = groups.reduce((sum, g) => sum + Math.min(g.quantity, k), 0);
    if (usable >= k * n) packs = k;
    else break;
  }
  if (packs < 1) return [];
  groups.sort((a, b) => a.price - b.price);
  let remaining = packs * n;
  const targets = [];
  for (const g of groups) {
    if (remaining <= 0) break;
    let take = Math.min(g.quantity, packs, remaining);
    remaining -= take;
    for (const l of g.lines) {
      if (take <= 0) break;
      const q = Math.min(l.quantity, take);
            targets.push({ cartLine: { id: l.id, quantity: q } });
      take -= q;
    }
  }
  return targets;
}
