import { authenticate } from "../【entity-shopify¦canonical_name=Shopify】.server";

export const loader = async ({ request }) => {
  await authenticate.admin(request);
  return null;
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
  const cards = [
    { label: "Revenue from bundles", value: "$2,450.00", note: "This month" },
    { label: "Best selling bundle", value: "Example bundle", note: "35 sales this month" },
    { label: "Bundle conversion", value: "20%", note: "100 viewed, 20 bought" },
    { label: "Often bought together", value: "Oxygen + Liquid", note: "Most frequent pair" },
  ];

  return (
    <div style={{ maxWidth: 720, margin: "24px auto", padding: 16, fontFamily: "sans-serif" }}>
      <h1>Dashboard</h1>
      <p style={{ color: "#b54708", fontSize: 14 }}>
        Sample data. These figures are examples and are not yet connected to your orders.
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
