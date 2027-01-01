import { useLoaderData, useFetcher } from "react-router";
import { authenticate } from "../shopify.server";

const WINDOW_DAYS = 60; // read_orders only gives the last 60 days
const MIN_PAIR_ORDERS = 3; // a pair must be in at least this many orders (use 1 to test)
const MAX_SUGGESTIONS = 3;
const MAX_ORDER_PAGES = 3; // 3 x 100 orders
const MAX_DISMISSED_SHOWN = 50;

async function gql(admin, query, variables = {}) {
  const res = await admin.graphql(query, { variables });
  const json = await res.json();
  if (json.errors?.length) {
    throw new Error(json.errors.map((e) => e.message).join(" "));
  }
  return json.data;
}

function parseJson(value, fallback) {
  try {
    return value ? JSON.parse(value) : fallback;
  } catch {
    return fallback;
  }
}

const pairKey = (a, b) => [a, b].sort().join("|");

function weightToLb(weight, weightUnit) {
  if (typeof weight !== "number") return 0;
  if (weightUnit === "KILOGRAMS") return weight * 2.20462;
  if (weightUnit === "GRAMS") return weight / 453.592;
  if (weightUnit === "OUNCES") return weight / 16;
  return weight; // POUNDS
}

// Products already in a bundle (a product can only be in one bundle for now)
async function getBundleProductIds(admin) {
  const data = await gql(
    admin,
    `#graphql
    query SuggestionBundles {
      discountNodes(first: 100) {
        nodes {
          id
          metafields(first: 20) { nodes { namespace key value } }
          discount { ... on DiscountAutomaticApp { title } }
        }
      }
    }`,
  );
  const ids = new Set();
  for (const node of data.discountNodes.nodes) {
    if (!node.id.includes("DiscountAutomaticNode")) continue;
    if (!node.discount?.title) continue;
    const mf = node.metafields.nodes.find(
      (m) =>
        m.key === "config" &&
        (m.namespace === "$app:bundle" ||
          m.namespace === "app:bundle" ||
          m.namespace.endsWith("--bundle")),
    );
    const config = parseJson(mf?.value, {});
    if (Array.isArray(config.productIds)) {
      for (const id of config.productIds) ids.add(id);
    }
  }
  return ids;
}

async function getShopAndRefused(admin) {
  const data = await gql(
    admin,
    `#graphql
    query SuggestionShop {
      shop {
        id
        refused: metafield(namespace: "$app:ai", key: "refused") { value }
      }
    }`,
  );
  return {
    shopId: data.shop.id,
    refused: parseJson(data.shop.refused?.value, []),
  };
}

// Saves the list of dismissed pairs. Returns the list of Shopify user errors.
async function saveRefused(admin, shopId, list) {
  const data = await gql(
    admin,
    `#graphql
    mutation SaveRefused($metafields: [MetafieldsSetInput!]!) {
      metafieldsSet(metafields: $metafields) {
        userErrors { field message }
      }
    }`,
    {
      metafields: [
        {
          ownerId: shopId,
          namespace: "$app:ai",
          key: "refused",
          type: "json",
          value: JSON.stringify(list),
        },
      ],
    },
  );
  return data.metafieldsSet.userErrors || [];
}

export async function loader({ request }) {
  const { admin } = await authenticate.admin(request);
  const empty = {
    error: null,
    suggestions: [],
    dismissed: [],
    totalOrders: 0,
    windowDays: WINDOW_DAYS,
    minOrders: MIN_PAIR_ORDERS,
  };
  try {
    const since = new Date(Date.now() - WINDOW_DAYS * 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);

    // 1. Recent orders, newest first
    const orders = [];
    let after = null;
    for (let page = 0; page < MAX_ORDER_PAGES; page++) {
      const data = await gql(
        admin,
        `#graphql
        query SuggestionOrders($query: String!, $after: String) {
          orders(first: 100, after: $after, query: $query, sortKey: CREATED_AT, reverse: true) {
            pageInfo { hasNextPage endCursor }
            nodes {
              lineItems(first: 20) {
                nodes { product { id title } }
              }
            }
          }
        }`,
        { query: `created_at:>=${since}`, after },
      );
      orders.push(...data.orders.nodes);
      if (!data.orders.pageInfo.hasNextPage) break;
      after = data.orders.pageInfo.endCursor;
    }

    // 2. Existing bundles and dismissed suggestions
    const bundleProductIds = await getBundleProductIds(admin);
    let refused = [];
    try {
      refused = (await getShopAndRefused(admin)).refused;
    } catch (e) {
      console.error("Could not read refused suggestions:", e);
    }

    // 3. Count products and pairs (one point per order)
    const productCounts = {};
    const pairCounts = {};
    for (const order of orders) {
      const ids = new Set();
      for (const line of order.lineItems.nodes) {
        if (line.product?.id) ids.add(line.product.id);
      }
      const list = [...ids];
      for (const id of list) productCounts[id] = (productCounts[id] || 0) + 1;
      for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
          const key = pairKey(list[i], list[j]);
          pairCounts[key] = (pairCounts[key] || 0) + 1;
        }
      }
    }

    // 4. Candidate pairs
    const candidates = [];
    for (const [key, count] of Object.entries(pairCounts)) {
      if (count < MIN_PAIR_ORDERS) continue;
      if (refused.includes(key)) continue;
      const [a, b] = key.split("|");
      if (bundleProductIds.has(a) || bundleProductIds.has(b)) continue;
      const baseId = productCounts[a] <= productCounts[b] ? a : b;
      const base = productCounts[baseId];
      candidates.push({ key, ids: [a, b], count, base, baseId, share: count / base });
    }
    candidates.sort((x, y) => y.share - x.share || y.count - x.count);
    const top = candidates.slice(0, 12);

    // 5. Keep only products that can really be sold
    let suggestions = [];
    if (top.length) {
      const ids = [...new Set(top.flatMap((c) => c.ids))];
      const data = await gql(
        admin,
        `#graphql
        query SuggestionProducts($ids: [ID!]!) {
          nodes(ids: $ids) {
            ... on Product {
              id
              title
              status
              isGiftCard
              tracksInventory
              totalInventory
              variants(first: 1) {
                nodes {
                  inventoryItem {
                    measurement {
                      weight { value unit }
                    }
                  }
                }
              }
            }
          }
        }`,
        { ids },
      );
      const byId = {};
      for (const p of data.nodes) if (p?.id) byId[p.id] = p;
      const sellable = (p) =>
        p &&
        p.status === "ACTIVE" &&
        !p.isGiftCard &&
        !(p.tracksInventory && p.totalInventory <= 0);
      suggestions = top
        .filter((c) => c.ids.every((id) => sellable(byId[id])))
        .slice(0, MAX_SUGGESTIONS)
        .map((c) => {
          const weights = c.ids.map((id) => {
            const wObj = byId[id]?.variants?.nodes?.[0]?.inventoryItem?.measurement?.weight;
            return weightToLb(wObj?.value, wObj?.unit);
          });
          const totalWeightLb = weights.reduce((sum, w) => sum + (Number(w) || 0), 0);
          return {
            key: c.key,
            ids: c.ids,
            titles: c.ids.map((id) => byId[id].title),
            count: c.count,
            base: c.base,
            baseTitle: byId[c.baseId].title,
            weights,
            totalWeightLb,
          };
        });
    }

    // 6. Dismissed pairs, shown at the bottom of the page (never blocks the page)
    let dismissed = [];
    try {
      const shown = refused.slice(-MAX_DISMISSED_SHOWN).reverse();
      const dismissedIds = [
        ...new Set(shown.flatMap((k) => k.split("|"))),
      ].filter((id) => id.startsWith("gid://shopify/Product/"));
      const titleById = {};
      if (dismissedIds.length) {
        const data = await gql(
          admin,
          `#graphql
          query DismissedProducts($ids: [ID!]!) {
            nodes(ids: $ids) {
              ... on Product { id title }
            }
          }`,
          { ids: dismissedIds },
        );
        for (const p of data.nodes) if (p?.id) titleById[p.id] = p.title;
      }
      dismissed = shown
        .map((key) => {
          const ids = key.split("|");
          return {
            key,
            ids,
            titles: ids.map((id) => titleById[id] || "Deleted product"),
          };
        })
        .filter((d) => d.ids.length === 2);
    } catch (e) {
      console.error("Could not load dismissed suggestions:", e);
    }

    return { ...empty, suggestions, dismissed, totalOrders: orders.length };
  } catch (error) {
    console.error("Suggestions loader error:", error);
    return { ...empty, error: error?.message || "Unable to load your orders." };
  }
}

export async function action({ request }) {
  const { admin } = await authenticate.admin(request);
  const form = await request.formData();
  const intent = String(form.get("intent") || "");

  // Show all dismissed suggestions again
  if (intent === "clear_refused") {
    try {
      const { shopId } = await getShopAndRefused(admin);
      const errors = await saveRefused(admin, shopId, []);
      if (errors.length) {
        return { ok: false, message: "Could not save your choice: " + errors.map((e) => e.message).join(" ") };
      }
      return {
        ok: true,
        message: "All dismissed suggestions were restored. They will appear again if they still qualify.",
      };
    } catch (e) {
      console.error("Clear refused error:", e);
      return { ok: false, message: "Could not save your choice." };
    }
  }

  const ids = parseJson(String(form.get("ids") || "[]"), []);
  const valid =
    Array.isArray(ids) &&
    ids.length === 2 &&
    ids.every((id) => typeof id === "string" && id.startsWith("gid://shopify/Product/"));
  if (!valid) return { ok: false, message: "Invalid suggestion." };
  const key = pairKey(ids[0], ids[1]);

  if (intent === "refuse") {
    try {
      const { shopId, refused } = await getShopAndRefused(admin);
      const next = [...new Set([...refused, key])].slice(-200);
      const errors = await saveRefused(admin, shopId, next);
      if (errors.length) {
        return { ok: false, message: "Could not save your choice: " + errors.map((e) => e.message).join(" ") };
      }
      return { ok: true, message: "Suggestion dismissed. You can restore it at the bottom of this page." };
    } catch (e) {
      console.error("Refuse error:", e);
      return { ok: false, message: "Could not save your choice." };
    }
  }

  // Show one dismissed suggestion again
  if (intent === "unrefuse") {
    try {
      const { shopId, refused } = await getShopAndRefused(admin);
      const next = refused.filter((k) => k !== key);
      const errors = await saveRefused(admin, shopId, next);
      if (errors.length) {
        return { ok: false, message: "Could not save your choice: " + errors.map((e) => e.message).join(" ") };
      }
      return {
        ok: true,
        message: "Suggestion restored. It will appear again if it still qualifies.",
      };
    } catch (e) {
      console.error("Unrefuse error:", e);
      return { ok: false, message: "Could not save your choice." };
    }
  }

  if (intent === "accept") {
    const percentage = Number(form.get("percentage"));
    if (!Number.isFinite(percentage) || percentage < 1 || percentage > 90) {
      return { ok: false, message: "The discount must be between 1 and 90%." };
    }
    try {
      // Re-check everything on the server
      const data = await gql(
        admin,
        `#graphql
        query AcceptProducts($ids: [ID!]!) {
          nodes(ids: $ids) {
            ... on Product { id title handle status }
          }
        }`,
        { ids },
      );
      const products = ids.map((id) => data.nodes.find((n) => n?.id === id));
      if (products.some((p) => !p || p.status !== "ACTIVE")) {
        return { ok: false, message: "One of these products is no longer active." };
      }
      const bundleProductIds = await getBundleProductIds(admin);
      if (ids.some((id) => bundleProductIds.has(id))) {
        return { ok: false, message: "One of these products is already in a bundle." };
      }

      const handles = products.map((p) => p.handle);
      const title = `Suggested - ${products.map((p) => p.title).join(" + ")}`;
      const config = { title, productIds: ids, percentage, bundleType: "fixed", minItems: ids.length };

      const createData = await gql(
        admin,
        `#graphql
        mutation CreateBundle($automaticAppDiscount: DiscountAutomaticAppInput!) {
          discountAutomaticAppCreate(automaticAppDiscount: $automaticAppDiscount) {
            automaticAppDiscount { discountId title }
            userErrors { field message }
          }
        }`,
        {
          automaticAppDiscount: {
            title,
            functionHandle: "bundle-discount",
            startsAt: new Date().toISOString(),
            discountClasses: ["PRODUCT"],
            combinesWith: { orderDiscounts: true, productDiscounts: false, shippingDiscounts: true },
            metafields: [
              { namespace: "$app:bundle", key: "config", type: "json", value: JSON.stringify(config) },
            ],
          },
        },
      );
      const created = createData.discountAutomaticAppCreate;
      if (created.userErrors?.length) {
        return { ok: false, message: created.userErrors.map((e) => e.message).join(" ") };
      }
      if (!created.automaticAppDiscount) {
        return { ok: false, message: "Shopify could not create the bundle." };
      }

      const metaData = await gql(
        admin,
        `#graphql
        mutation SetBundleConfig($metafields: [MetafieldsSetInput!]!) {
          metafieldsSet(metafields: $metafields) {
            userErrors { field message }
          }
        }`,
        {
          metafields: ids.map((ownerId) => ({
            ownerId,
            namespace: "bundlekit",
            key: "config",
            type: "json",
            value: JSON.stringify({ percentage, handles, bundleType: "fixed", minItems: handles.length }),
          })),
        },
      );
      const metaErrors = metaData.metafieldsSet.userErrors || [];
      if (metaErrors.length) {
        // Undo the discount so nothing is left half-created
        try {
          await gql(
            admin,
            `#graphql
            mutation RollbackBundle($id: ID!) {
              discountAutomaticDelete(id: $id) { userErrors { message } }
            }`,
            { id: created.automaticAppDiscount.discountId },
          );
        } catch (e) {
          console.error("Rollback failed:", e);
        }
        return {
          ok: false,
          message: "The bundle could not be completed, so nothing was created: " + metaErrors.map((e) => e.message).join(" "),
        };
      }

      return { ok: true, message: `Bundle created: ${title} (${percentage}% off). You can see it in Bundles.` };
    } catch (e) {
      console.error("Accept error:", e);
      return { ok: false, message: "Something went wrong. Please try again." };
    }
  }

  return { ok: false, message: "No action." };
}

export default function Suggestions() {
  const { error, suggestions, dismissed, totalOrders, windowDays, minOrders } = useLoaderData();
  const fetcher = useFetcher();
  const busy = fetcher.state !== "idle";
  const result = fetcher.data;

  return (
    <div style={{ background: "#F3F0FF", minHeight: "100vh", padding: 20, fontFamily: "sans-serif" }}>
      <div style={{ maxWidth: 900, margin: "0 auto" }}>
        {/* HEADER - same style as Bundles / Dashboard */}
        <div
          style={{
            background: "linear-gradient(90deg, #7C3AED 0%, #4F46E5 55%, #2563EB 100%)",
            borderRadius: 16,
            padding: "24px 28px",
            color: "#fff",
            boxShadow: "0 10px 30px rgba(124,58,237,0.25)",
          }}
        >
          <h1 style={{ margin: 0, fontSize: 28, fontWeight: 800 }}>Suggestions</h1>
          <p style={{ margin: "8px 0 0 0", fontSize: 14, opacity: 0.95, lineHeight: 1.5 }}>
            Product pairing suggestions based on your orders. Boost sales by offering a discount when customers buy these products together.
          </p>
          <p style={{ margin: "10px 0 0 0", fontSize: 13, opacity: 0.9 }}>
            Based on your orders of the last {windowDays} days. Nothing is created until you accept.
          </p>
        </div>

        {result?.message && (
          <p
            style={{
              marginTop: 16,
              background: result.ok ? "#E6F4EA" : "#FDECEA",
              color: result.ok ? "#14532D" : "#7A1F1F",
              padding: "12px 16px",
              borderRadius: 12,
              fontSize: 14,
            }}
          >
            {result.message}
          </p>
        )}

        {error && (
          <p style={{ marginTop: 16, color: "#B42318", background: "#fff", padding: 16, borderRadius: 12 }}>
            Unable to load your data: {error}
          </p>
        )}

        {/* NO SUGGESTION */}
        {!error && suggestions.length === 0 && (
          <div style={{ marginTop: 16, border: "1px solid #E9E5FF", borderRadius: 16, padding: 20, background: "#fff" }}>
            <h2 style={{ margin: "0 0 8px 0", color: "#1E1B4B", fontSize: 20 }}>No suggestion yet</h2>
            <p style={{ margin: 0, color: "#555", fontSize: 14, lineHeight: 1.6 }}>
              Bundlekit needs at least {minOrders} orders containing the same two products (not already in a bundle).{" "}
              Orders analysed: {totalOrders}.
            </p>
          </div>
        )}

        {/* SUGGESTIONS LIST */}
        {suggestions.map((s) => (
          <div
            key={s.key}
            style={{
              marginTop: 16,
              background: "#fff",
              border: "1px solid #E9E5FF",
              borderRadius: 16,
              padding: 20,
              boxShadow: "0 4px 16px rgba(124,58,237,0.08)",
            }}
          >
            <span
              style={{
                display: "inline-block",
                background: "#EDE9FE",
                color: "#6D28D9",
                fontSize: 12,
                fontWeight: 700,
                padding: "4px 10px",
                borderRadius: 999,
                marginBottom: 12,
              }}
            >
              SUGGESTED
            </span>

            <h2 style={{ margin: "0 0 10px 0", color: "#1E1B4B", fontSize: 20, lineHeight: 1.4 }}>
              {s.titles[0]} <span style={{ color: "#7C3AED" }}>+</span> {s.titles[1]}
            </h2>

            <p style={{ margin: "0 0 6px 0", color: "#555", fontSize: 14, lineHeight: 1.6 }}>
              Bought together in <strong style={{ color: "#1E1B4B" }}>{s.count}</strong> of your last {totalOrders} orders, which is{" "}
              {Math.round((s.count / s.base) * 100)}% of the orders containing &ldquo;{s.baseTitle}&rdquo;.
            </p>

            <p
              style={{
                margin: "0 0 16px 0",
                fontSize: 14,
                fontWeight: 600,
                color: (Number(s.totalWeightLb) || 0) === 0 ? "#666" : "#1A7F37",
              }}
            >
              {(Number(s.totalWeightLb) || 0) === 0
                ? "Total weight: 0.0 lb - Check product weights in Shopify > Products > Shipping"
                : `Total weight: ${Number(s.totalWeightLb).toFixed(1)} lb`}
            </p>

            <fetcher.Form method="post" style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
              <input type="hidden" name="ids" value={JSON.stringify(s.ids)} />
              <label style={{ fontSize: 14, color: "#1E1B4B", fontWeight: 600 }}>
                Discount (%){" "}
                <input
                  name="percentage"
                  type="number"
                  min="1"
                  max="90"
                  defaultValue="10"
                  style={{
                    width: 70,
                    padding: "10px 8px",
                    borderRadius: 10,
                    border: "1px solid #DDD6FE",
                    fontSize: 14,
                    textAlign: "center",
                  }}
                />
              </label>
              <button
                type="submit"
                name="intent"
                value="accept"
                disabled={busy}
                style={{
                  background: "linear-gradient(90deg, #7C3AED, #2563EB)",
                  color: "#fff",
                  border: "none",
                  padding: "11px 22px",
                  borderRadius: 10,
                  cursor: "pointer",
                  fontWeight: 700,
                  fontSize: 14,
                }}
              >
                Accept
              </button>
              <button
                type="submit"
                name="intent"
                value="refuse"
                disabled={busy}
                style={{
                  background: "#fff",
                  color: "#DC2626",
                  border: "1px solid #FCA5A5",
                  padding: "11px 22px",
                  borderRadius: 10,
                  cursor: "pointer",
                  fontWeight: 700,
                  fontSize: 14,
                }}
              >
                Refuse
              </button>
            </fetcher.Form>
          </div>
        ))}

        {/* DISMISSED - THIS IS THE IMPORTANT PART */}
        {dismissed.length > 0 && (
          <div style={{ marginTop: 32 }}>
            <div
              style={{
                background: "#fff",
                border: "1px solid #E9E5FF",
                borderRadius: 16,
                padding: 20,
                boxShadow: "0 4px 16px rgba(124,58,237,0.08)",
              }}
            >
              <h2 style={{ margin: "0 0 8px 0", color: "#1E1B4B", fontSize: 20 }}>Dismissed suggestions</h2>
              <p style={{ margin: "0 0 16px 0", color: "#666", fontSize: 14, lineHeight: 1.6 }}>
                These are the suggestions you refused. They will not appear above anymore. You can bring one back with
                &ldquo;Show again&rdquo;, or bring all of them back with &ldquo;Clear all&rdquo;. A restored suggestion appears
                again only if it still qualifies.
              </p>

              {dismissed.map((d) => (
                <div
                  key={d.key}
                  style={{
                    display: "flex",
                    gap: 10,
                    alignItems: "center",
                    justifyContent: "space-between",
                    flexWrap: "wrap",
                    border: "1px solid #EDE9FE",
                    borderRadius: 12,
                    padding: 12,
                    marginBottom: 10,
                    background: "#F8F7FF",
                  }}
                >
                  <span style={{ flex: 1, minWidth: 180, color: "#1E1B4B", fontSize: 14, fontWeight: 600 }}>
                    {d.titles.join(" + ")}
                  </span>
                  <fetcher.Form method="post">
                    <input type="hidden" name="ids" value={JSON.stringify(d.ids)} />
                    <button
                      type="submit"
                      name="intent"
                      value="unrefuse"
                      disabled={busy}
                      style={{
                        background: "linear-gradient(90deg, #7C3AED, #2563EB)",
                        color: "#fff",
                        border: "none",
                        padding: "9px 16px",
                        borderRadius: 10,
                        cursor: "pointer",
                        fontWeight: 700,
                        fontSize: 13,
                      }}
                    >
                      Show again
                    </button>
                  </fetcher.Form>
                </div>
              ))}

              <fetcher.Form method="post" style={{ marginTop: 12 }}>
                <button
                  type="submit"
                  name="intent"
                  value="clear_refused"
                  disabled={busy}
                  onClick={(e) => {
                    if (!confirm("Show all dismissed suggestions again?")) e.preventDefault();
                  }}
                  style={{
                    background: "#fff",
                    color: "#B42318",
                    border: "1px solid #FCA5A5",
                    padding: "9px 16px",
                    borderRadius: 10,
                    cursor: "pointer",
                    fontWeight: 700,
                    fontSize: 13,
                  }}
                >
                  Clear all
                </button>
              </fetcher.Form>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
