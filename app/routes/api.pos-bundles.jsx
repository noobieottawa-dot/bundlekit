import { authenticate } from "../shopify.server";

function parseConfig(value) {
  if (!value) return {};
  try { return typeof value === "string" ? JSON.parse(value) : value; }
  catch { return {}; }
}

export const loader = async ({ request }) => {
  let admin;
  try {
    const auth = await authenticate.pos(request);
    admin = auth.admin;
  } catch (e) {
    const auth = await authenticate.admin(request);
    admin = auth.admin;
  }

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
      productIds: Array.isArray(config.productIds) ? config.productIds : [],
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
            variants(first: 1) { nodes { id title } }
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
      };
    }
  }

  for (const b of bundles) {
    b.products = b.productIds.map((id) => productMap[id]).filter(Boolean);
  }

  return Response.json(
    { bundles },
   { headers: {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
} }
  );
};

export const action = async ({ request }) => {
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, OPTIONS",
        "Access-Control-Allow-Headers": "Authorization, Content-Type",
      },
    });
  }
  return Response.json({ error: "Method not allowed" }, { status: 405 });
};