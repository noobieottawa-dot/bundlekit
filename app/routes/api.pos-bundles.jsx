import { authenticate, unauthenticated } from "../shopify.server";

function parseConfig(value) {
  if (!value) return {};
  try { return typeof value === "string" ? JSON.parse(value) : value; }
  catch { return {}; }
}

export const loader = async ({ request }) => {
    const { cors, sessionToken } =
    await authenticate.pos(request);
  const shop = sessionToken.dest
    .replace("https://", "");
  const { admin } =
    await unauthenticated.admin(shop);

  const response = await admin.graphql(
    `#graphql
    query PosBundles {
      discountNodes(first: 50) {
        nodes {
          id
          metafields(first: 20) { nodes { namespace key value } }
          discount {
            ... on DiscountAutomaticApp { title }
          }
        }
      }
    }`
  );
  const json = await response.json();
  const bundles = [];

  for (const node of json.data?.discountNodes?.nodes || []) {
    if (!node.discount) continue;
    if (!node.id.includes("DiscountAutomaticNode")) continue;
    const mf = (node.metafields?.nodes || []).find(
      (m) => m.key === "config" &&
        (m.namespace === "$app:bundle" || m.namespace === "app:bundle" || m.namespace.endsWith("--bundle"))
    );
    if (!mf) continue;
    const config = parseConfig(mf.value);
    bundles.push({
      id: node.id,
      title: node.discount.title,
      bundleType: config.bundleType || "fixed",
      minItems: Number(config.minItems) || 0,
      productIds: [
  ...new Set([
    ...(Array.isArray(config.productIds) ? config.productIds : []),
    ...(Array.isArray(config.giftProductIds) ? config.giftProductIds : []),
  ]),
],
      config,
      products: [],
    });
  }

  const allIds = [...new Set(bundles.flatMap((b) => b.productIds))];
  const productMap = {};
  if (allIds.length) {
    const pres = await admin.graphql(
      `#graphql
      query PosProducts($ids: [ID!]!) {
        nodes(ids: $ids) {
          ... on Product {
            id
            title
            variants(first: 20) { nodes { id title } }
          }
        }
      }`,
      { variables: { ids: allIds } }
    );
    const pjson = await pres.json();
    for (const p of pjson.data?.nodes || []) {
      if (!p) continue;
      productMap[p.id] = {
        id: p.id,
        title: p.title,
        variantId: p.variants?.nodes?.[0]?.id || null,
        variants: p.variants?.nodes || [],
      };
    }
  }

  for (const b of bundles) {
    b.products = b.productIds.map((id) => productMap[id]).filter(Boolean);
  }

   return cors(Response.json({ bundles }));
};

