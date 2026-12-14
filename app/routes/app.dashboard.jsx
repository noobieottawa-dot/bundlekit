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
        bundles.push({ title, productIds: config.productIds, percentage: Number(config.percentage) || 0 });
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
              createdAt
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
    // Sales by Day - last 7 days, real orders with a bundle
    const dayLabels = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const last7 = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(now);
      d.setDate(d.getDate() - i);
      last7.push({ key: d.toISOString().slice(0, 10), label: dayLabels[d.getDay()], count: 0 });
    }
    const byDayMap = {};
    for (const d of last7) byDayMap[d.key] = d;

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
        // Count this order in Sales by Day
        const dayKey = String(order.createdAt || "").slice(0, 10);
        if (byDayMap[dayKey]) byDayMap[dayKey].count += 1;
      }

      const titles = [...productTitles];
      for (let i = 0; i < titles.length; i++) {
        for (let j = i + 1; j < titles.length; j++) {
          const pair = [titles[i], titles[j]].sort().join(" + ");
          pairCounts[pair] = (pairCounts[pair] || 0) + 1;
        }
      }
    }

    const topBundles = Object.entries(bundleCounts)
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 4);
    const bundlesSold = Object.values(bundleCounts).reduce((s, v) => s + v, 0);
    const avgDiscount = bundles.length
      ? Math.round(bundles.reduce((s, b) => s + (b.percentage || 0), 0) / bundles.length)
      : 0;
    const maxDay = Math.max(1, ...last7.map((d) => d.count));

    return {
      error: null,
      currency,
      truncated,
      orderCount: orders.length,
      ordersWithBundle,
      bundleRevenue: bundleRevenue.toFixed(2),
      bundlesSold,
      avgDiscount,
      bestBundle: top(bundleCounts),
      bestPair: top(pairCounts),
      topBundles,
      salesByDay: last7,
      maxDay,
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

export default function Dashboard() {
  const d = useLoaderData();

  if (d.error) {
    return (
      <div style={{ maxWidth: 720, margin: "0 auto", padding: "0 16px 32px", fontFamily: "sans-serif", background: "#f6f4ff", minHeight: "100vh" }}>
        <div style={{ background: "linear-gradient(135deg, #7c3aed 0%, #4f46e5 50%, #2563eb 100%)", borderRadius: "0 0 16px 16px", padding: "24px 20px", color: "#fff", margin: "0 -16px 20px" }}>
          <h1 style={{ margin: 0, fontSize: 28 }}>Dashboard</h1>
          <p style={{ margin: "8px 0 0", opacity: 0.9, fontSize: 14 }}>Real data. These figures come from your orders this month.</p>
        </div>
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
    { label: "Total orders", value: String(d.orderCount), note: "This month" },
    { label: "Bundles sold", value: String(d.bundlesSold || 0), note: "This month" },
    { label: "Average discount", value: d.avgDiscount ? d.avgDiscount + "%" : "No bundle yet", note: "Across your bundles" },
  ];

  return (
    <div style={{ maxWidth: 720, margin: "0 auto", padding: "0 16px 32px", fontFamily: "sans-serif", background: "#f6f4ff", minHeight: "100vh" }}>
      <div style={{ background: "linear-gradient(135deg, #7c3aed 0%, #4f46e5 50%, #2563eb 100%)", borderRadius: "0 0 16px 16px", padding: "24px 20px", color: "#fff", margin: "0 -16px 20px" }}>
        <h1 style={{ margin: 0, fontSize: 28 }}>Dashboard</h1>
        <p style={{ margin: "8px 0 0", opacity: 0.9, fontSize: 14 }}>Real data. These figures come from your orders this month.</p>
      </div>
      {d.truncated && (
        <p style={{ color: "#b54708", fontSize: 13 }}>
          Only the 500 most recent orders of the month are included.
        </p>
      )}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 12, marginBottom: 14 }}>
        {cards.map((c) => (
          <div key={c.label} style={{ border: "1px solid #e9e5ff", borderRadius: 14, padding: 16, background: "#fff", boxShadow: "0 4px 16px rgba(124,58,237,0.08)" }}>
            <p style={{ margin: 0, fontSize: 13, color: "#555" }}>{c.label}</p>
            <p style={{ margin: "8px 0 4px", fontSize: 24, fontWeight: 700, color: "#1e1b4b" }}>{c.value}</p>
            <p style={{ margin: 0, fontSize: 12, color: "#777" }}>{c.note}</p>
          </div>
        ))}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 12 }}>
        <div style={{ border: "1px solid #e9e5ff", borderRadius: 14, padding: 16, background: "#fff", boxShadow: "0 4px 16px rgba(124,58,237,0.08)" }}>
          <h2 style={{ margin: "0 0 4px", fontSize: 18, color: "#1e1b4b" }}>Sales by Day</h2>
          <p style={{ margin: "0 0 14px", fontSize: 12, color: "#777" }}>Orders with a bundle - Last 7 days</p>
          <div style={{ display: "flex", alignItems: "flex-end", gap: 8, height: 120 }}>
            {(d.salesByDay || []).map((day) => (
              <div key={day.key} style={{ flex: 1, textAlign: "center" }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: "#6d28d9", marginBottom: 4 }}>{day.count}</div>
                <div style={{ height: Math.max(8, Math.round((day.count / (d.maxDay || 1)) * 90)), background: "linear-gradient(180deg,#7c3aed,#2563eb)", borderRadius: "6px 6px 0 0" }} />
                <div style={{ fontSize: 11, color: "#555", marginTop: 4 }}>{day.label}</div>
              </div>
            ))}
          </div>
        </div>
        <div style={{ border: "1px solid #e9e5ff", borderRadius: 14, padding: 16, background: "#fff", boxShadow: "0 4px 16px rgba(124,58,237,0.08)" }}>
          <h2 style={{ margin: "0 0 4px", fontSize: 18, color: "#1e1b4b" }}>Top bundles</h2>
          <p style={{ margin: "0 0 12px", fontSize: 12, color: "#777" }}>Your best bundles this month - real names, real sales</p>
          {(d.topBundles || []).length === 0 && <p style={{ fontSize: 13, color: "#555" }}>No bundle sold yet this month. Your packs will appear here once a customer buys one.</p>}
          {(d.topBundles || []).map((b) => (
            <div key={b.name} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px 0", borderTop: "1px solid #f3f0ff" }}>
              <span style={{ fontSize: 14, fontWeight: 600, color: "#1e1b4b" }}>{b.name}</span>
              <span style={{ fontSize: 14, fontWeight: 700, color: "#6d28d9" }}>{b.count}</span>
            </div>
          ))}
        </div>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 12, marginTop: 12 }}>
        <div style={{ border: "1px solid #e9e5ff", borderRadius: 14, padding: 16, background: "#fff", boxShadow: "0 4px 16px rgba(124,58,237,0.08)" }}>
          <p style={{ margin: 0, fontSize: 13, color: "#555" }}>Best selling bundle</p>
          <p style={{ margin: "8px 0 4px", fontSize: 20, fontWeight: 700, color: "#1e1b4b" }}>{d.bestBundle.name || "No bundle sold yet"}</p>
          <p style={{ margin: 0, fontSize: 12, color: "#777" }}>{d.bestBundle.count ? d.bestBundle.count + " orders this month" : "This month"}</p>
        </div>
        <div style={{ border: "1px solid #e9e5ff", borderRadius: 14, padding: 16, background: "#fff", boxShadow: "0 4px 16px rgba(124,58,237,0.08)" }}>
          <p style={{ margin: 0, fontSize: 13, color: "#555" }}>Orders with a bundle</p>
          <p style={{ margin: "8px 0 4px", fontSize: 20, fontWeight: 700, color: "#1e1b4b" }}>{d.ordersWithBundle} of {d.orderCount}</p>
          <p style={{ margin: 0, fontSize: 12, color: "#777" }}>{share}% of this month&apos;s orders</p>
        </div>
        <div style={{ border: "1px solid #e9e5ff", borderRadius: 14, padding: 16, background: "#fff", boxShadow: "0 4px 16px rgba(124,58,237,0.08)" }}>
          <p style={{ margin: 0, fontSize: 13, color: "#555" }}>Often bought together</p>
          <p style={{ margin: "8px 0 4px", fontSize: 20, fontWeight: 700, color: "#1e1b4b" }}>{d.bestPair.name || "No pair yet"}</p>
          <p style={{ margin: 0, fontSize: 12, color: "#777" }}>{d.bestPair.count ? d.bestPair.count + " orders together" : "This month"}</p>
        </div>
      </div>
    </div>
  );
}
