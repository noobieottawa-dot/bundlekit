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
  const bundleType = config.bundleType === "mix_match" || config.bundleType === "quantity" ? config.bundleType : "fixed";
  const valid =
    Array.isArray(productIds) &&
        productIds.length >= (bundleType === "quantity" ? 1 : 2) &&
    typeof percentage === "number" &&
    percentage > 0 &&
    percentage <= 100;
  if (!valid) return NO_DISCOUNT;
  const lines = [];
  for (const line of input.cart.lines) {
    if (line.merchandise.__typename !== "ProductVariant") continue;
    const productId = line.merchandise.product.id;
    if (productIds.includes(productId)) {
      lines.push({
        id: line.id,
        productId,
        quantity: line.quantity,
        price: Number(line.cost?.amountPerQuantity?.amount ?? 0),
      });
    }
  }
    let appliedPercentage = percentage;
  let targets;
  if (bundleType === "quantity") {
    const totalQty = lines.reduce((sum, l) => sum + l.quantity, 0);
    const tiers = Array.isArray(config.tiers) ? [...config.tiers].sort((a, b) => a.quantity - b.quantity) : [];
    let chosen = null;
    for (const tier of tiers) {
      if (totalQty >= tier.quantity) chosen = tier;
    }
    if (!chosen) return NO_DISCOUNT;
    appliedPercentage = chosen.percentage;
   targets = lines.map((l) => ({ cartLine: { id: l.id, quantity: l.quantity } }));
  } else if (bundleType === "mix_match") {
    targets = mixMatchTargets(lines, config.minItems);
  } else {
    targets = fixedTargets(lines, productIds);
  }
  if (!targets.length) return NO_DISCOUNT;
  return {
    operations: [
      {
        productDiscountsAdd: {
          candidates: [
            {
             message: `Pack -${appliedPercentage}%`,
              targets,
             value: { percentage: { value: appliedPercentage } },
            },
          ],
          selectionStrategy: "FIRST",
        },
      },
    ],
  };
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
