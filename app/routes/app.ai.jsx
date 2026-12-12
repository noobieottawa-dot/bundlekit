import { useLoaderData, useFetcher } from "react-router";
import { authenticate } from "../shopify.server";

async function runGraphQL(admin, query, variables = {}) {
  const response = await admin.graphql(query, { variables });
  const json = await response.json();
  if (json.errors?.length) throw new Error(json.errors.map((e) => e.message).join(" "));
  return json.data;
}

export async function loader({ request }) {
  const { admin } = await authenticate.admin(request);

  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();

  // 1. Commandes de ce mois-ci
  const ordersData = await runGraphQL(
    admin,
    `#graphql
    query getOrders($query: String!) {
      orders(first: 100, query: $query) {
        edges {
          node {
            lineItems(first: 20) {
              edges { node { title } }
            }
          }
        }
      }
    }`,
    { query: `created_at:>=${monthStart}` }
  );
  const orders = ordersData.orders.edges.map((e) => e.node);

  // 2. Packs qui existent déjà, comme dans Bundles
  const bundlesData = await runGraphQL(
    admin,
    `#graphql
    query ListBundles {
      discountNodes(first: 50) {
        nodes {
          id
          metafields(first: 20) {
            nodes { namespace key value }
          }
          discount {
            ... on DiscountAutomaticApp { title }
          }
        }
      }
    }`
  );
  const existingPairs = new Set();
  for (const node of bundlesData?.discountNodes?.nodes || []) {
    if (!node.id.includes("DiscountAutomaticNode")) continue;
    const mf = (node.metafields?.nodes || []).find((m) => m.key === "config");
    let config = {};
    try { config = mf?.value ? JSON.parse(mf.value) : {}; } catch { config = {}; }
    const ids = Array.isArray(config.productIds) ? config.productIds : [];
    // On va résoudre les IDs en titres plus bas, pour l'instant on stocke les IDs
    // On stocke aussi les titres via products query
    if (ids.length) {
      // On garde les IDs pour comparer après
      existingPairs.add("IDS:" + [...ids].sort().join(","));
    }
  }

  // 3. On récupère tous les produits pour convertir titre -> id / handle
  const productsData = await runGraphQL(
    admin,
    `#graphql
    query getAllProducts {
      products(first: 100) {
        edges { node { id title handle } }
      }
    }`
  );
  const allProducts = productsData.products.edges.map((e) => e.node);
  const byTitle = {};
  const byId = {};
  for (const p of allProducts) {
    byTitle[p.title] = p;
    byId[p.id] = p;
  }

  // 4. On convertit les paires existantes IDs -> titres
  const existingTitlePairs = new Set();
  for (const node of bundlesData?.discountNodes?.nodes || []) {
    if (!node.id.includes("DiscountAutomaticNode")) continue;
    const mf = (node.metafields?.nodes || []).find((m) => m.key === "config");
    let config = {};
    try { config = mf?.value ? JSON.parse(mf.value) : {}; } catch { config = {}; }
    const ids = Array.isArray(config.productIds) ? config.productIds : [];
    const titles = ids.map((id) => byId[id]?.title).filter(Boolean);
    for (let i = 0; i < titles.length; i++) {
      for (let j = i + 1; j < titles.length; j++) {
        existingTitlePairs.add([titles[i], titles[j]].sort().join(" + "));
      }
    }
  }

  // 5. On compte les paires dans les commandes
  const pairCounts = {};
  for (const order of orders) {
    const titles = order.lineItems.edges.map((e) => e.node.title);
    const unique = [...new Set(titles)];
    for (let i = 0; i < unique.length; i++) {
      for (let j = i + 1; j < unique.length; j++) {
        const key = [unique[i], unique[j]].sort().join(" + ");
        pairCounts[key] = (pairCounts[key] || 0) + 1;
      }
    }
  }

  // 6. Meilleure paire QUI N'EXISTE PAS ENCORE
  let bestPair = null;
  let bestCount = 0;
  const sorted = Object.entries(pairCounts).sort((a, b) => b[1] - a[1]);
  for (const [key, count] of sorted) {
    if (!existingTitlePairs.has(key)) {
      bestPair = key;
      bestCount = count;
      break;
    }
  }

  let bestProducts = [];
  if (bestPair) {
    const titles = bestPair.split(" + ");
    bestProducts = titles.map((t) => byTitle[t]).filter(Boolean);
  }

  return {
    bestPair,
    bestCount,
    totalOrders: orders.length,
    bestProducts,
  };
}

export async function action({ request }) {
  const { admin } = await authenticate.admin(request);
  const form = await request.formData();
  const intent = String(form.get("intent") || "");
  const pair = String(form.get("pair") || "");

  if (intent === "refuse") {
    return { ok: true, message: "Proposition refusée. Aucun pack créé." };
  }

  if (intent === "accept" && pair) {
    try {
      let products = [];
      try { products = JSON.parse(String(form.get("products") || "[]")); } catch { products = []; }
      if (products.length < 2) return { ok: false, message: "Impossible de trouver les 2 produits pour créer le pack." };

      const productIds = products.map((p) => p.id);
      const handles = products.map((p) => p.handle);
      const percentage = 10;
      const title = `AI - ${pair}`;
      const config = { productIds, percentage, bundleType: "fixed", minItems: productIds.length };

      // 1. Créer le vrai pack Bundlekit, comme dans Bundles
      const createData = await runGraphQL(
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
            metafields: [{ namespace: "$app:bundle", key: "config", type: "json", value: JSON.stringify(config) }],
          },
        }
      );
      const createResult = createData.discountAutomaticAppCreate;
      if (createResult.userErrors?.length) {
        return { ok: false, message: "Erreur : " + createResult.userErrors.map((e) => e.message).join(" ") };
      }
      if (!createResult.automaticAppDiscount) {
        return { ok: false, message: "Shopify n'a pas pu créer le pack." };
      }

      // 2. Mettre le config sur chaque produit, comme dans Bundles
      const metaData = await runGraphQL(
        admin,
        `#graphql
        mutation SetBundleConfig($metafields: [MetafieldsSetInput!]!) {
          metafieldsSet(metafields: $metafields) {
            userErrors { field message }
          }
        }`,
        {
          metafields: productIds.map((ownerId) => ({
            ownerId,
            namespace: "bundlekit",
            key: "config",
            type: "json",
            value: JSON.stringify({ percentage, handles, bundleType: "fixed", minItems: handles.length }),
          })),
        }
      );
      const metaErrors = metaData.metafieldsSet.userErrors || [];
      if (metaErrors.length) {
        return { ok: false, message: "Pack créé, mais produit non mis à jour : " + metaErrors.map((e) => e.message).join(" ") };
      }

      return { ok: true, message: `Pack Fixed créé : ${title} à 10%. Va dans Bundles pour le voir, et sur ta page produit.` };
    } catch (e) {
      console.error("AI accept error:", e);
      return { ok: false, message: "Erreur : " + (e.message || "Impossible de créer le pack.") };
    }
  }

  return { ok: false, message: "Aucune action." };
}

export default function AiPage() {
  const { bestPair, bestCount, totalOrders, bestProducts } = useLoaderData();
  const fetcher = useFetcher();
  const result = fetcher.data;

  return (
    <div style={{ padding: "20px", maxWidth: "700px" }}>
      <h1>AI Suggestions</h1>
      <p style={{ color: "#666" }}>AI proposes only. It never creates a pack alone. You decide.</p>

      <div style={{ marginTop: "20px", border: "1px solid #ddd", borderRadius: "12px", padding: "16px", background: "#fff" }}>
        {bestPair ? (
          <>
            <h2 style={{ margin: "0 0 8px 0" }}>Proposed pack : {bestPair}</h2>
            <p style={{ margin: "0 0 8px 0" }}><b>Proposed discount : 10% - Fixed bundle</b></p>
            <p style={{ margin: "0 0 8px 0", color: "#555" }}>
              Why ? These 2 products were bought together {bestCount} time{bestCount > 1 ? "s" : ""} this month, in {totalOrders} order{totalOrders > 1 ? "s" : ""}, and this pair is not in an existing pack yet.
            </p>
            <p style={{ margin: "0 0 12px 0", color: "#b00020" }}>
              What does not work : Check your packs with 0 sales this month.
            </p>

            {result?.message && (
              <p style={{ background: result.ok ? "#e6f4ea" : "#fdecea", padding: "10px", borderRadius: "8px" }}>
                {result.message}
              </p>
            )}

            <fetcher.Form method="post" style={{ display: "flex", gap: "10px" }}>
              <input type="hidden" name="pair" value={bestPair} />
              <input type="hidden" name="products" value={JSON.stringify(bestProducts)} />
              <button type="submit" name="intent" value="accept" style={{ background: "#008060", color: "#fff", border: "none", padding: "10px 16px", borderRadius: "8px", cursor: "pointer" }}>
                Accept
              </button>
              <button type="submit" name="intent" value="refuse" style={{ background: "#f0f0f0", color: "#000", border: "none", padding: "10px 16px", borderRadius: "8px", cursor: "pointer" }}>
                Refuse
              </button>
            </fetcher.Form>
            <p style={{ marginTop: "10px", fontSize: "12px", color: "#888" }}>
              Accept creates a real Fixed Bundlekit pack. Refuse creates nothing.
            </p>
          </>
        ) : (
          <>
            <h2 style={{ margin: "0 0 8px 0" }}>No new suggestion</h2>
            <p style={{ margin: 0, color: "#555" }}>
              All pairs bought this month are already in an existing pack, or no pair found. Make a new order with a new pair, then refresh.
            </p>
            {result?.message && <p style={{ marginTop: "10px" }}>{result.message}</p>}
          </>
        )}
      </div>
    </div>
  );
}
