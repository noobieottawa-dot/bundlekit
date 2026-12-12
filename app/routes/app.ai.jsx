import { json } from "@remix-run/node";
import { useLoaderData } from "@remix-run/react";
import { authenticate } from "../shopify.server";

export async function loader({ request }) {
  const { admin } = await authenticate.admin(request);

  // 1. On prend les commandes de ce mois-ci, comme le Dashboard
  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();

  const ordersResponse = await admin.graphql(
    `#graphql
    query getOrders($query: String!) {
      orders(first: 100, query: $query) {
        edges {
          node {
            lineItems(first: 20) {
              edges {
                node {
                  title
                  quantity
                }
              }
            }
          }
        }
      }
    }`,
    { variables: { query: `created_at:>=${monthStart}` } }
  );

  const ordersJson = await ordersResponse.json();
  const orders = ordersJson.data.orders.edges.map((e) => e.node);

  // 2. On compte les paires, comme le Dashboard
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

  let bestPair = null;
  let bestCount = 0;
  for (const key in pairCounts) {
    if (pairCounts[key] > bestCount) {
      bestCount = pairCounts[key];
      bestPair = key;
    }
  }

  return json({
    bestPair,
    bestCount,
    totalOrders: orders.length,
  });
}

export default function AiPage() {
  const { bestPair, bestCount, totalOrders } = useLoaderData();

  return (
    <div style={{ padding: "20px", maxWidth: "700px" }}>
      <h1>AI Suggestions</h1>
      <p style={{ color: "#666" }}>
        AI proposes only. It never creates a pack alone. You decide.
      </p>

      <button
        style={{
          background: "#000",
          color: "#fff",
          border: "none",
          padding: "12px 20px",
          borderRadius: "8px",
          cursor: "pointer",
          marginTop: "10px",
        }}
      >
        Proposer des packs
      </button>

      <div
        style={{
          marginTop: "20px",
          border: "1px solid #ddd",
          borderRadius: "12px",
          padding: "16px",
          background: "#fff",
        }}
      >
        {bestPair ? (
          <>
            <h2 style={{ margin: "0 0 8px 0" }}>Proposed pack : {bestPair}</h2>
            <p style={{ margin: "0 0 8px 0" }}>
              <b>Proposed discount : 10%</b>
            </p>
            <p style={{ margin: "0 0 8px 0", color: "#555" }}>
              Why ? These 2 products were bought together {bestCount} time
              {bestCount > 1 ? "s" : ""} this month, in {totalOrders} order
              {totalOrders > 1 ? "s" : ""}, but there is no pack for them yet.
            </p>
            <p style={{ margin: "0 0 12px 0", color: "#b00020" }}>
              What does not work : Check your packs with 0 sales this month.
            </p>
            <div style={{ display: "flex", gap: "10px" }}>
              <button
                style={{
                  background: "#008060",
                  color: "#fff",
                  border: "none",
                  padding: "10px 16px",
                  borderRadius: "8px",
                  cursor: "pointer",
                }}
              >
                Accept
              </button>
              <button
                style={{
                  background: "#f0f0f0",
                  color: "#000",
                  border: "none",
                  padding: "10px 16px",
                  borderRadius: "8px",
                  cursor: "pointer",
                }}
              >
                Refuse
              </button>
            </div>
            <p style={{ marginTop: "10px", fontSize: "12px", color: "#888" }}>
              For now, Accept does nothing. In the next step, it will create the pack.
            </p>
          </>
        ) : (
          <>
            <h2 style={{ margin: "0 0 8px 0" }}>No suggestion yet</h2>
            <p style={{ margin: 0, color: "#555" }}>
              No pair found this month. Make a test order with 2 products together, then refresh.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
