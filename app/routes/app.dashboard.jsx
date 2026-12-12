import { useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";

async function gql(admin, query, variables = {}) {
  const res = await admin.graphql(query, { variables });
  const json = await res.json();
  if (json.errors?.length) {
    throw new Error(json.errors.map((e) => e.message).join(" "));
  }
  return json.data;
}

function parseConfig(value) {
  try {
    return typeof value === "string" ? JSON.parse(value) : value || {};
  } catch {
    return {};
  }
}

function top(counts) {
  let name = null;
  let count = 0;
  for (const [k, v] of Object.entries(counts)) {
    if (v > count) {
      name = k;
      count = v;
    }
  }
  return { name, count };
}

export const loader = async ({ request }) => {
  const { admin, session } = await authenticate.admin(request);
  try {
    // 1. The merchant's bundles
    const bundleData = await gql(
      admin,
      `#graphql
      query DashboardBundles {
        discountNodes(first: 50) {
          nodes {
            metafields(first: 20) { nodes { namespace key value } }
            discount { ... on DiscountAutomaticApp { title } }
          }
        }
      }`,
    );
    const bundles = [];
    for (const node of bundleData.discountNodes.nodes) {
      const title = node.discount?.title;
      if (!title) continue;
      const mf = node.metafields.nodes.find(
        (m) =>
          m.key === "config" &&
          (m.namespace === "$app:bundle" ||
            m.namespace === "app:bundle" ||
            m.namespace.endsWith("--bundle")),
      );
      const config = parseConfig(mf?.value);
      if (Array.isArray(config.productIds)) {
        bundles.push({ title, productIds: config.productIds });
      }
    }

    // 2. Orders of this month
    const now = new Date();
    const monthStart = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1),
    )
      .toISOString()
      .slice(0, 10);

    const orders = [];
    let currency = "USD";
    let after = null;
    let truncated = false;
    for (let page = 0; page < 5; page++) {
      const data = await gql(
        admin,
        `#graphql
        query DashboardOrders($query: String!, $after: String) {
          shop { currencyCode }
          orders(first: 100, after: $after, query: $query, sortKey: CREATED_AT, reverse: true) {
            pageInfo { hasNextPage endCursor }
            nodes {
              id
              lineItems(first: 50) {
                nodes {
                  quantity
                  product { id title }
                  discountedTotalSet { shopMoney { amount } }
                  discountAllocations {
                    discountApplication {
                      __typename
                      ... on AutomaticDiscountApplication { title }
                    }
                  }
                }
              }
            }
          }
        }`,
        { query: `created_at:>=${monthStart}`, after },
      );
      currency = data.shop?.currencyCode || currency;
      orders.push(...data.orders.nodes);
      if (!data.orders.pageInfo.hasNextPage) break;
      after = data.orders.pageInfo.endCursor;
      if (page === 4) truncated = true;
    }

    // 3. Statistics
    let bundleRevenue = 0;
    let ordersWithBundle = 0;
    const bundleCounts = {};
    const pairCounts = {};

    for (const order of orders) {
      const bundleProductIds = new Set();
      const matchedTitles = new Set();
      const productTitles = new Set();

      for (const line of order.lineItems.nodes) {
        if (line.product?.title) productTitles.add(line.product.title);
        const apps = (line.discountAllocations || [])
          .map((a) => a.discountApplication)
          .filter((a) => a?.__typename === "AutomaticDiscountApplication");
        const isBundleLine = apps.some(
          (a) =>
            (a.title || "").startsWith("Pack -") ||
            bundles.some((b) => b.title === a.title),
        );
        if (!isBundleLine) continue;
        bundleRevenue += Number(line.discountedTotalSet?.shopMoney?.amount || 0);
        if (line.product?.id) bundleProductIds.add(line.product.id);
        for (const a of apps) {
          if (bundles.some((b) => b.title === a.title)) matchedTitles.add(a.title);
        }
      }

      if (bundleProductIds.size > 0) {
        ordersWithBundle += 1;
        let names = [...matchedTitles];
        if (!names.length) {
          const match = bundles
            .filter((b) =>
              [...bundleProductIds].every((id) => b.productIds.includes(id)),
            )
            .sort((x, y) => x.productIds.length - y.productIds.length)[0];
          names = [match ? match.title : "Unknown bundle"];
        }
        for (const n of names) bundleCounts[n] = (bundleCounts[n] || 0) + 1;
      }

      const titles = [...productTitles];
      for (let i = 0; i < titles.length; i++) {
        for (let j = i + 1; j < titles.length; j++) {
          const pair = [titles[i], titles[j]].sort().join(" + ");
          pairCounts[pair] = (pairCounts[pair] || 0) + 1;
        }
      }
    }

    return {
      error: null,
      currency,
      truncated,
      orderCount: orders.length,
      ordersWithBundle,
      bundleRevenue: bundleRevenue.toFixed(2),
      bestBundle: top(bundleCounts),
      bestPair: top(pairCounts),
    };
  } catch (error) {
    console.error("Dashboard loader error:", error);
    const message =
      error instanceof Response
        ? `Shopify returned an error (${error.status}).`
        : error?.message || "Unable to load your orders.";
   return { error: message, scopes: session.scope || "none" };
  }
};

const cardStyle = {
  border: "1px solid #ddd",
  borderRadius: 8,
  padding: 16,
  background: "#fff",
};
const labelStyle = { margin: 0, fontSize: 14, color: "#555" };
const valueStyle = { margin: "8px 0 4px", fontSize: 24, fontWeight: 700 };
const noteStyle = { margin: 0, fontSize: 13, color: "#777" };

export default function Dashboard() {
  const d = useLoaderData();

  if (d.error) {
    return (
      <div style={{ maxWidth: 720, margin: "24px auto", padding: 16, fontFamily: "sans-serif" }}>
        <h1>Dashboard</h1>
        <p style={{ color: "#b42318" }}>Unable to load your data: {d.error}</p>
        <p style={{ fontSize: 13, color: "#555" }}>Permissions granted to the app: {d.scopes}</p>
      </div>
    );
  }

  const money = (v) =>
    new Intl.NumberFormat("en-US", { style: "currency", currency: d.currency }).format(Number(v));
  const share = d.orderCount ? Math.round((d.ordersWithBundle / d.orderCount) * 100) : 0;

  const cards = [
    { label: "Revenue from bundles", value: money(d.bundleRevenue), note: "This month" },
    {
      label: "Best selling bundle",
      value: d.bestBundle.name || "No bundle sold yet",
      note: d.bestBundle.count ? `${d.bestBundle.count} orders this month` : "This month",
    },
    {
      label: "Orders with a bundle",
      value: `${d.ordersWithBundle} of ${d.orderCount}`,
      note: `${share}% of this month's orders`,
    },
    {
      label: "Often bought together",
      value: d.bestPair.name || "No pair yet",
      note: d.bestPair.count ? `${d.bestPair.count} orders together` : "This month",
    },
  ];

  return (
    <div style={{ maxWidth: 720, margin: "24px auto", padding: 16, fontFamily: "sans-serif" }}>
      <h1>Dashboard</h1>
      <p style={{ color: "#067647", fontSize: 14 }}>
        Real data. These figures come from your orders this month.
      </p>
      {d.truncated && (
        <p style={{ color: "#b54708", fontSize: 13 }}>
          Only the 500 most recent orders of the month are included.
        </p>
      )}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 16 }}>
        {cards.map((c) => (
          <div key={c.label} style={cardStyle}>
            <p style={labelStyle}>{c.label}</p>
            <p style={valueStyle}>{c.value}</p>
            <p style={noteStyle}>{c.note}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
