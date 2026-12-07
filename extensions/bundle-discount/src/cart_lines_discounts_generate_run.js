/**
 * @typedef {import("../generated/api").CartInput} RunInput
 * @typedef {import("../generated/api").CartLinesDiscountsGenerateRunResult} CartLinesDiscountsGenerateRunResult
 */

const NO_DISCOUNT = { operations: [] };

/**
 * Config lue dans la metafield de la remise :
 *  - Fixed (par défaut) : {"productIds": [...], "percentage": 10}
 *  - Mix & Match : {"productIds": [...], "percentage": 10, "bundleType": "mix_match", "minItems": 3}
 * @param {RunInput} input
 * @returns {CartLinesDiscountsGenerateRunResult}
 */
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
  const bundleType = config.bundleType === "mix_match" ? "mix_match" : "fixed";
  const valid =
    Array.isArray(productIds) &&
    productIds.length >= 2 &&
    typeof percentage === "number" &&
    percentage > 0 &&
    percentage <= 100;
  if (!valid) return NO_DISCOUNT;

  // Lignes du panier qui appartiennent au pack
  const lines = [];
  for (const line of input.cart.lines) {
    if (line.merchandise.__typename !== "ProductVariant") continue;
    const productId = line.merchandise.product.id;
    if (productIds.includes(productId)) {
      lines.push({ id: line.id, productId, quantity: line.quantity });
    }
  }

  const targets =
    bundleType === "mix_match"
      ? mixMatchTargets(lines, config.minItems)
      : fixedTargets(lines, productIds);

  if (!targets.length) return NO_DISCOUNT;

  return {
    operations: [
      {
        productDiscountsAdd: {
          candidates: [
            {
              message: `Pack -${percentage}%`,
              targets,
              value: { percentage: { value: percentage } },
            },
          ],
          selectionStrategy: "FIRST",
        },
      },
    ],
  };
}

// Fixed : la remise ne s'applique qu'au nombre de packs COMPLETS dans le panier.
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

// Mix & Match : remise sur des groupes de "minItems" articles pris dans la liste.
function mixMatchTargets(lines, minItems) {
  const n = Number(minItems);
  if (!Number.isInteger(n) || n < 2) return [];

  const totalUnits = lines.reduce((sum, l) => sum + l.quantity, 0);
  let remaining = Math.floor(totalUnits / n) * n;
  if (remaining < 1) return [];

  const targets = [];
  for (const l of lines) {
    if (remaining <= 0) break;
    const take = Math.min(l.quantity, remaining);
    targets.push({ cartLine: { id: l.id, quantity: take } });
    remaining -= take;
  }
  return targets;
}