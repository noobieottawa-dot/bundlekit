import { useState } from "react";
import { useLoaderData, useSearchParams } from "react-router";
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

const amountOf = (set) => Number(set?.shopMoney?.amount || 0);
const round = (v) => Math.round(v * 100) / 100;

export const loader = async ({ request }) => {
  const { admin, session } = await authenticate.admin(request);
  const days = new URL(request.url).searchParams.get("days") === "7" ? 7 : 30;
  try {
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

    // Days are in UTC, like the month start
    const now = new Date();
    const dayKeyAt = (offset) =>
      new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - offset))
        .toISOString()
        .slice(0, 10);
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
      .toISOString()
      .slice(0, 10);
    const start30 = dayKeyAt(29);
    const since = start30 < monthStart ? start30 : monthStart;

    let shopTz = "UTC";
    const orders = [];
    let currency = "USD";
    let after = null;
    let truncated = false;
    for (let page = 0; page < 5; page++) {
      const data = await gql(
        admin,
        `#graphql
        query DashboardOrders($query: String!, $after: String) {
          shop { currencyCode ianaTimezone }
          orders(first: 100, after: $after, query: $query, sortKey: CREATED_AT, reverse: true) {
            pageInfo { hasNextPage endCursor }
            nodes {
              id
              createdAt
              totalPriceSet { shopMoney { amount } }
              totalRefundedSet { shopMoney { amount } }
              lineItems(first: 50) {
                nodes {
                  quantity
                  product { id title }
                  discountedTotalSet { shopMoney { amount } }
                  discountAllocations {
                    allocatedAmountSet { shopMoney { amount } }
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
        { query: `created_at:>=${since}`, after },
      );
      currency = data.shop?.currencyCode || currency;
      shopTz = data.shop?.ianaTimezone || shopTz;
      orders.push(...data.orders.nodes);
      if (!data.orders.pageInfo.hasNextPage) break;
      after = data.orders.pageInfo.endCursor;
      if (page === 4) truncated = true;
    }

    // Cards: current month
    let orderCount = 0;
    let bundleRevenue = 0;
    let ordersWithBundle = 0;
    const bundleCounts = {};
    const pairCounts = {};

    const shopDay = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: shopTz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
    // Charts: last 30 days
    const series = [];
    for (let i = days - 1; i >= 0; i--) {
      const key = shopDay(new Date(Date.now() - i * 86400000));
      const date = new Date(key + "T00:00:00Z");
      series.push({
        date: key,
        label: date.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }),
        weekday: date.toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" }),
        revenue: 0,
        orders: 0,
        discounts: 0,
      });
    }
    const byDay = Object.fromEntries(series.map((d) => [d.date, d]));
    const perBundle = new Map(bundles.map((b) => [b.title, { name: b.title, revenue: 0, orders: 0 }]));
    const withB = { total: 0, count: 0 };
    const withoutB = { total: 0, count: 0 };

    for (const order of orders) {
      const dayKey = order.createdAt ? shopDay(new Date(order.createdAt)) : "";
      const refundTotal = amountOf(order.totalPriceSet) + amountOf(order.totalRefundedSet);
      const refundFactor = refundTotal > 0 ? Math.max(0, 1 - amountOf(order.totalRefundedSet) / refundTotal) : 1;
      const inMonth = dayKey >= monthStart;
      const in30 = dayKey >= start30;
      const bundleProductIds = new Set();
      const matchedTitles = new Set();
      const productTitles = new Set();
      const bundleLines = [];
      for (const line of order.lineItems.nodes) {
        if (line.product?.title) productTitles.add(line.product.title);
        const allocations = (line.discountAllocations || []).filter(
          (x) => x.discountApplication?.__typename === "AutomaticDiscountApplication",
        );
        const packAllocations = allocations.filter((x) => {
          const t = x.discountApplication.title || "";
          return t.startsWith("Pack -") || bundles.some((b) => b.title === t);
        });
        if (!packAllocations.length) continue;
        const revenue = amountOf(line.discountedTotalSet) * refundFactor;
        if (line.product?.id) bundleProductIds.add(line.product.id);
        const title = packAllocations
          .map((x) => x.discountApplication.title)
          .find((t) => bundles.some((b) => b.title === t));
        if (title) matchedTitles.add(title);
        bundleLines.push({
          title,
          revenue,
          discount: packAllocations.reduce((s, x) => s + amountOf(x.allocatedAmountSet), 0) * refundFactor,
        });
      }

      const hasBundle = bundleProductIds.size > 0;
      let names = [...matchedTitles];
      if (hasBundle && !names.length) {
        const match = bundles
          .filter((b) => [...bundleProductIds].some((id) => b.productIds.includes(id)))
          .sort((x, y) => [...bundleProductIds].filter((id) => y.productIds.includes(id)).length - [...bundleProductIds].filter((id) => x.productIds.includes(id)).length || x.productIds.length - y.productIds.length)[0];
        names = [match ? match.title : "Unknown bundle"];
      }

      if (inMonth) {
        orderCount += 1;
        for (const l of bundleLines) bundleRevenue += l.revenue;
        if (hasBundle) {
          ordersWithBundle += 1;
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

      if (in30) {
        const group = hasBundle ? withB : withoutB;
        group.total += amountOf(order.totalPriceSet);
        group.count += 1;
        const seen = new Set();
        for (const l of bundleLines) {
          const name = l.title || names[0];
          if (!name) continue;
          if (!perBundle.has(name)) perBundle.set(name, { name, revenue: 0, orders: 0 });
          const row = perBundle.get(name);
          row.revenue += l.revenue;
          if (!seen.has(name)) row.orders += 1;
          seen.add(name);
        }
        const day = byDay[dayKey];
        if (day) {
          if (hasBundle) day.orders += 1;
          for (const l of bundleLines) {
            day.revenue += l.revenue;
            day.discounts += l.discount;
          }
        }
      }
    }

    const rows = [...perBundle.values()].map((r) => ({ ...r, revenue: round(r.revenue) }));
    const sold = rows.filter((r) => r.orders > 0).sort((a, b) => b.revenue - a.revenue).slice(0, 5);
    const revenueByBundle = [...sold, ...rows.filter((r) => r.orders === 0)];
    const revenueByDay = series.map((d) => ({ ...d, revenue: round(d.revenue), discounts: round(d.discounts) }));
    const topBundles = Object.entries(bundleCounts)
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 4);
    const bundlesSold = Object.values(bundleCounts).reduce((s, v) => s + v, 0);
    const avgDiscount = bundles.length
      ? Math.round(bundles.reduce((s, b) => s + (b.percentage || 0), 0) / bundles.length)
      : 0;
    const average = (g) => (g.count ? round(g.total / g.count) : 0);

    return {
      error: null,
      currency,
      truncated,
      days,
      orderCount,
      ordersWithBundle,
      bundleRevenue: bundleRevenue.toFixed(2),
      bundlesSold,
      avgDiscount,
      bestBundle: top(bundleCounts),
      bestPair: top(pairCounts),
      topBundles,
      revenueByDay,
      revenueByBundle,
      discountsGiven: {
        total: round(revenueByDay.reduce((s, d) => s + d.discounts, 0)),
        byDay: revenueByDay.map((d) => ({ date: d.date, label: d.label, amount: d.discounts })),
      },
      averageOrderValue: {
        withBundle: average(withB),
        withoutBundle: average(withoutB),
        withCount: withB.count,
        withoutCount: withoutB.count,
      },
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

const INK = "#1e1b4b";
const GRADIENT = "linear-gradient(180deg,#8b5cf6,#2563eb)";
const page = { maxWidth: 1200, margin: "0 auto", padding: "20px 16px 32px", fontFamily: "Inter, sans-serif", background: "#f6f4ff", minHeight: "100vh", color: INK, boxSizing: "border-box" };
const card = { border: "1px solid #e9e5ff", borderRadius: 18, padding: 20, background: "#fff", boxShadow: "0 12px 30px -20px rgba(62,36,160,0.5)", boxSizing: "border-box", minWidth: 0 };
const row = { display: "flex", flexWrap: "wrap", gap: 14, marginTop: 14 };
const third = { ...card, flex: "1 1 280px" };
const muted = { margin: "4px 0 0", fontSize: 12, color: "#6b6785" };
const h2 = { margin: 0, fontSize: 17 };
const big = { margin: "10px 0 4px", fontSize: 28, fontWeight: 700, overflowWrap: "anywhere" };
const button = (active) => ({ border: "1px solid #d9d3f3", background: active ? "#4c22b5" : "#fff", color: active ? "#fff" : INK, borderRadius: 10, padding: "9px 14px", fontWeight: 600, cursor: "pointer" });

function RevenueChart({ data, money }) {
  const [picked, setPicked] = useState(null);
  const max = Math.max(1, ...data.map((d) => d.revenue));
  const points = data.map((d, i) => [(i * 1000) / (data.length - 1), 230 - (d.revenue / max) * 210]);
  const line = points.reduce((path, [x, y], i) => {
    if (!i) return `M${x} ${y}`;
    const [px, py] = points[i - 1];
    const mid = (px + x) / 2;
    return `${path} C${mid} ${py} ${mid} ${y} ${x} ${y}`;
  }, "");
  const peak = data.findIndex((d) => d.revenue === Math.max(...data.map((x) => x.revenue)));
  const shown = data[picked] || data[peak];
  const total = data.reduce((s, d) => s + d.revenue, 0);
  return (
    <div style={{ ...card, flex: "2 1 480px", border: "none", color: "#fff", background: "linear-gradient(125deg,#1e1456,#4c22b5 60%,#2153d6)" }}>
      <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
        <h2 style={h2}>Bundle revenue per day</h2>
        <strong style={{ fontSize: 24 }}>{money(total)}</strong>
      </div>
      <p style={{ margin: "8px 0", fontSize: 13, color: "#d6d0ff" }}>
        {total ? `${picked === null ? "Best day, " : ""}${shown.label}: ${money(shown.revenue)}` : "No bundle sales in this period"}
      </p>
      <svg viewBox="0 0 1000 240" preserveAspectRatio="none" style={{ width: "100%", height: 230, display: "block" }} role="img" aria-label="Bundle revenue per day">
        <defs>
          <linearGradient id="bk-area" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#a78bfa" stopOpacity="0.65" />
            <stop offset="1" stopColor="#60a5fa" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[20, 90, 160, 230].map((y) => (
          <line key={y} x1="0" x2="1000" y1={y} y2={y} stroke="#fff" strokeOpacity="0.12" />
        ))}
        <path d={`${line} L1000 240 L0 240 Z`} fill="url(#bk-area)" />
        <path d={line} fill="none" stroke="#fff" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
        {data.map((d, i) => (
          <rect key={d.date} x={points[i][0] - 500 / data.length} y="0" width={1000 / data.length} height="240" fill="transparent" onPointerEnter={() => setPicked(i)} onClick={() => setPicked(i)}>
            <title>{`${d.label}: ${money(d.revenue)}`}</title>
          </rect>
        ))}
      </svg>
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, color: "#d6d0ff", marginTop: 6 }}>
        <span>{data[0].label}</span>
        <span>{data[Math.floor((data.length - 1) / 2)].label}</span>
        <span>{data[data.length - 1].label}</span>
      </div>
    </div>
  );
}

function Bars({ items, format, showValues }) {
  const max = Math.max(1, ...items.map((i) => i.value));
  return (
    <>
      <div style={{ display: "flex", alignItems: "flex-end", gap: items.length > 7 ? 2 : 8, height: 140, marginTop: 14, borderBottom: "1px solid #e9e5ff" }}>
        {items.map((i) => (
          <div key={i.key} title={`${i.label}: ${format(i.value)}`} style={{ flex: 1, minWidth: 0, textAlign: "center" }}>
            {showValues && <div style={{ fontSize: 12, fontWeight: 700 }}>{format(i.value)}</div>}
            <div style={{ height: (i.value / max) * 110, background: GRADIENT, borderRadius: "5px 5px 0 0" }} />
          </div>
        ))}
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: "#6b6785", marginTop: 6 }}>
        {showValues
          ? items.map((i) => <span key={i.key} style={{ flex: 1, textAlign: "center" }}>{i.weekday}</span>)
          : <><span>{items[0].label}</span><span>{items[items.length - 1].label}</span></>}
      </div>
    </>
  );
}

export default function Dashboard() {
  const d = useLoaderData();
  const [params, setParams] = useSearchParams();
  if (d.error) {
    return (
      <div style={page}>
        <h1 style={{ margin: 0, fontSize: 28 }}>Dashboard</h1>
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
    { label: "Bundles sold", value: String(d.bundlesSold), note: "This month" },
    { label: "Average discount", value: d.avgDiscount + "%", note: "Across your bundles" },
  ];
  const period = `Last ${d.days} days`;
  const setDays = (n) => {
    const next = new URLSearchParams(params);
    next.set("days", String(n));
    setParams(next, { preventScrollReset: true });
  };
  const exportCsv = () => {
    const lines = ["date,revenue,orders,discounts", ...d.revenueByDay.map((x) => [x.date, x.revenue, x.orders, x.discounts].join(","))];
    const url = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `bundlekit-last-${d.days}-days.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const maxBundle = Math.max(1, ...d.revenueByBundle.map((b) => b.revenue));
  const aov = d.averageOrderValue;
  const maxAov = Math.max(1, aov.withBundle, aov.withoutBundle);

  return (
    <div style={page}>
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 28 }}>Dashboard</h1>
          <p style={muted}>Real data from your orders</p>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          {[7, 30].map((n) => (
            <button key={n} type="button" style={button(d.days === n)} aria-pressed={d.days === n} onClick={() => setDays(n)}>{n} days</button>
          ))}
          <button type="button" style={button(false)} onClick={exportCsv}>Export CSV</button>
        </div>
      </div>
      {d.truncated && (
        <p style={{ color: "#b54708", fontSize: 13 }}>Only the 500 most recent orders are included.</p>
      )}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 14, marginTop: 14 }}>
        {cards.map((c) => (
          <div key={c.label} style={card}>
            <p style={muted}>{c.label}</p>
            <p style={big}>{c.value}</p>
            <p style={muted}>{c.note}</p>
          </div>
        ))}
      </div>

      <div style={row}>
        <RevenueChart key={d.days} data={d.revenueByDay} money={money} />
        <div style={{ ...card, flex: "1 1 280px" }}>
          <h2 style={h2}>Revenue by bundle</h2>
          <p style={muted}>Last 30 days</p>
          {!d.revenueByBundle.length && <p style={muted}>No bundle created yet</p>}
          {d.revenueByBundle.map((b) => (
            <div key={b.name} style={{ marginTop: 16 }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 10, fontSize: 14 }}>
                <span style={{ overflowWrap: "anywhere" }}>{b.name}</span>
                <strong>{money(b.revenue)}</strong>
              </div>
              <div style={{ height: 8, borderRadius: 4, background: "#eeebfa", margin: "6px 0 0" }}>
                <div style={{ width: `${(b.revenue / maxBundle) * 100}%`, height: 8, borderRadius: 4, background: "linear-gradient(90deg,#7c3aed,#2563eb)" }} />
              </div>
              <p style={muted}>{b.orders} {b.orders === 1 ? "order" : "orders"}</p>
            </div>
          ))}
        </div>
      </div>

      <div style={row}>
        <div style={third}>
          <h2 style={h2}>Sales by Day</h2>
          <p style={muted}>Orders with a bundle, {period.toLowerCase()}</p>
          <Bars showValues={d.days === 7} format={String} items={d.revenueByDay.map((x) => ({ key: x.date, label: x.label, weekday: x.weekday, value: x.orders }))} />
        </div>
        <div style={third}>
          <h2 style={h2}>Discounts given</h2>
          <p style={muted}>{period}</p>
          <p style={big}>{money(d.discountsGiven.total)}</p>
          <Bars format={money} items={d.discountsGiven.byDay.map((x) => ({ key: x.date, label: x.label, value: x.amount }))} />
        </div>
        <div style={third}>
          <h2 style={h2}>Average order value</h2>
          <p style={muted}>Last 30 days</p>
          <div style={{ display: "flex", alignItems: "flex-end", gap: 20, marginTop: 20 }}>
            {[
              { label: "With a bundle", value: aov.withBundle, count: aov.withCount, color: GRADIENT },
              { label: "Without bundle", value: aov.withoutBundle, count: aov.withoutCount, color: "#c9c4e0" },
            ].map((g) => (
              <div key={g.label} style={{ flex: 1, textAlign: "center", minWidth: 0 }}>
                <strong>{money(g.value)}</strong>
                <div style={{ height: (g.value / maxAov) * 120, background: g.color, borderRadius: "10px 10px 0 0", marginTop: 6 }} />
                <p style={muted}>{g.label} ({g.count})</p>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div style={row}>
        <div style={third}>
          <h2 style={h2}>Top bundles</h2>
          <p style={muted}>This month</p>
          {!d.topBundles.length && <p style={muted}>No bundle sold yet</p>}
          {d.topBundles.map((b) => (
            <div key={b.name} style={{ display: "flex", justifyContent: "space-between", gap: 10, padding: "10px 0", borderBottom: "1px solid #f3f0ff", fontSize: 14 }}>
              <span>{b.name}</span>
              <strong style={{ color: "#6d28d9", whiteSpace: "nowrap" }}>{b.count} sold</strong>
            </div>
          ))}
        </div>
        <div style={third}>
          <h2 style={h2}>Best selling bundle</h2>
          <p style={big}>{d.bestBundle.name || "No bundle sold yet"}</p>
          <p style={muted}>{d.bestBundle.count} {d.bestBundle.count === 1 ? "order" : "orders"} this month</p>
          <h2 style={{ ...h2, marginTop: 24 }}>Orders with a bundle</h2>
          <p style={big}>{d.ordersWithBundle} of {d.orderCount}</p>
          <div style={{ height: 8, borderRadius: 4, background: "#eeebfa" }}>
            <div style={{ width: `${share}%`, height: 8, borderRadius: 4, background: "#5b30d6" }} />
          </div>
          <p style={muted}>{share}% of this month&apos;s orders</p>
        </div>
        <div style={third}>
          <h2 style={h2}>Often bought together</h2>
          <p style={big}>{d.bestPair.name || "No pair yet"}</p>
          <p style={muted}>{d.bestPair.count} {d.bestPair.count === 1 ? "order" : "orders"} together this month</p>
        </div>
      </div>
    </div>
  );
}
