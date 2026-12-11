import { authenticate } from "../shopify.server";
import { useLoaderData } from "react-router";
import { json } from "@remix-run/node";

export const loader = async ({ request }) => {
  const { admin } = await authenticate.admin(request);

  const response = await admin.graphql(
    `#graphql
    query {
      orders(first: 50, reverse: true) {
        edges {
          node {
            totalPriceSet { shopMoney { amount } }
            lineItems(first: 20) {
              edges {
                node { title quantity }
              }
            }
          }
        }
      }
    }`
  );

  const data = await response.json();
  const orders = data?.data?.orders?.edges || [];

  let totalRevenue = 0;
  const productCounts = {};
  const pairCounts = {};

  orders.forEach((edge) => {
    const order = edge.node;
    totalRevenue += parseFloat(order.totalPriceSet?.shopMoney?.amount || 0);

    const titles = [];
    (order.lineItems?.edges || []).forEach((itemEdge) => {
      const item = itemEdge.node;
      const name = item.title || "Unknown";
      titles.push(name);
      productCounts[name] = (productCounts[name] || 0) + (item.quantity || 1);
    });

    const uniqueTitles = [...new Set(titles)];
    for (let i = 0; i < uniqueTitles.length; i++) {
      for (let j = i + 1; j < uniqueTitles.length; j++) {
        const pair = [uniqueTitles[i], uniqueTitles[j]].sort().join(" + ");
        pairCounts[pair] = (pairCounts[pair] || 0) + 1;
      }
    }
  });

  let bestProduct = "No sales yet";
  let bestProductCount = 0;
  Object.keys(productCounts).forEach((name) => {
    if (productCounts[name] > bestProductCount) {
      bestProductCount = productCounts[name];
      bestProduct = name;
    }
  });

  let bestPair = "No pair yet";
  let bestPairCount = 0;
  Object.keys(pairCounts).forEach((pair) => {
    if (pairCounts[pair] > bestPairCount) {
      bestPairCount = pairCounts[pair];
      bestPair = pair;
    }
  });

  return json({
    totalRevenue: totalRevenue.toFixed(2),
    orderCount: orders.length,
    bestProduct,
    bestProductCount,
    bestPair,
    bestPairCount,
  });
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
  const data = useLoaderData();

  const cards = [
    { label: "Revenue from orders", value: "$" + data.totalRevenue, note: "Last 50 orders" },
    { label: "Orders", value: String(data.orderCount), note: "Last 50 orders" },
    { label: "Best selling product", value: data.bestProduct, note: data.bestProductCount + " sold" },
    { label: "Often bought together", value: data.bestPair, note: data.bestPairCount + " orders together" },
  ];

  return (
    <div style={{ maxWidth: 720, margin: "24px auto", padding: 16, fontFamily: "sans-serif" }}>
      <h1>Dashboard</h1>
      <p style={{ color: "#067647", fontSize: 14 }}>
        Real data. These figures come from your last 50 orders.
      </p>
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
