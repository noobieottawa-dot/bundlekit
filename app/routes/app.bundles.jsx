import { useState } from "react";
import { useFetcher, useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";

export const loader = async ({ request }) => {
  const { admin } = await authenticate.admin(request);

  try {
    const res = await admin.graphql(
      `#graphql
      query ListBundles {
        discountNodes(first: 50, query: "type:automatic_app") {
          nodes {
            id
            discount {
              ... on DiscountAutomaticApp {
                title
                discountId
                metafields(first: 20) {
                  nodes {
                    namespace
                    key
                    value
                  }
                }
              }
            }
          }
        }
      }`
    );
    const json = await res.json();
    const nodes = json.data?.discountNodes?.nodes || [];

    const bundles = [];
    for (const n of nodes) {
      const d = n.discount;
      if (!d) continue;
      const allMeta = d.metafields?.nodes || [];
      const meta = allMeta.find((m) => (m.namespace === "$app:bundle" || m.namespace === "app:bundle") && m.key === "config");
      let config = null;
      try { config = JSON.parse(meta?.value || "null"); } catch { config = null; }
      bundles.push({
        id: n.id,
        discountId: d.discountId,
        title: d.title,
        percentage: config?.percentage ?? 0,
        productIds: config?.productIds || [],
      });
    }
    return { bundles };
  } catch (e) {
    console.error("List bundles error", e);
    return { bundles: [] };
  }
};

export const action = async ({ request }) => {
  const { admin } = await authenticate.admin(request);
  const form = await request.formData();
  const intent = String(form.get("intent") || "create");

  if (intent === "delete") {
    const discountId = String(form.get("discountId") || "");
    const productIdsJson = String(form.get("productIds") || "[]");
    let productIds = [];
    try { productIds = JSON.parse(productIdsJson); } catch { productIds = []; }

    try {
      await admin.graphql(
        `#graphql
        mutation DeleteBundleDiscount($id: ID!) {
          discountAutomaticAppDelete(id: $id) {
            deletedAutomaticAppDiscountId
            userErrors { field message }
          }
        }`,
        { variables: { id: discountId } }
      );
      if (productIds.length) {
        await admin.graphql(
          `#graphql
          mutation ClearBundleMeta($m: [MetafieldsSetInput!]!) {
            metafieldsSet(metafields: $m) {
              userErrors { field message }
            }
          }`,
          {
            variables: {
              m: productIds.map((ownerId) => ({
                ownerId,
                namespace: "bundlekit",
                key: "config",
                type: "json",
                value: JSON.stringify({ percentage: 0, handles: [] }),
              })),
            },
          }
        );
      }
      return { success: true, deleted: true };
    } catch (e) {
      console.error("Delete error", e);
      return { error: "Unable to delete this bundle." };
    }
  }

  const title = String(form.get("title") || "").trim();
  const percentage = Number(form.get("percentage"));
  let products = [];
  try { products = JSON.parse(String(form.get("products") || "[]")); } catch { products = []; }

  if (!title) return { error: "Give your bundle a name." };
  if (!Number.isFinite(percentage) || percentage <= 0 || percentage > 90)
    return { error: "The discount must be between 1 and 90%." };
  if (products.length < 2 || products.length > 4)
    return { error: "Choose between 2 and 4 products." };

  const productIds = products.map((p) => p.id);
  const handles = products.map((p) => p.handle);

  const editDiscountId = String(form.get("editDiscountId") || "");
  if (editDiscountId) {
    try {
      await admin.graphql(
        `#graphql
        mutation DeleteOldForEdit($id: ID!) {
          discountAutomaticAppDelete(id: $id) {
            userErrors { field message }
          }
        }`,
        { variables: { id: editDiscountId } }
      );
    } catch {}
  }

  try {
    const discountRes = await admin.graphql(
      `#graphql
      mutation CreateBundleDiscount($d: DiscountAutomaticAppInput!) {
        discountAutomaticAppCreate(automaticAppDiscount: $d) {
          automaticAppDiscount { discountId }
          userErrors { field message }
        }
      }`,
      {
        variables: {
          d: {
            title,
            functionHandle: "bundle-discount",
            startsAt: new Date().toISOString(),
            discountClasses: ["PRODUCT"],
            combinesWith: { orderDiscounts: true, productDiscounts: false, shippingDiscounts: true },
            metafields: [
              { namespace: "$app:bundle", key: "config", type: "json", value: JSON.stringify({ productIds, percentage }) },
            ],
          },
        },
      },
    );
    const discountJson = await discountRes.json();
    const discountErrors = discountJson.data?.discountAutomaticAppCreate?.userErrors ?? [];
    if (discountErrors.length || discountJson.errors) {
      return { error: discountErrors.map((e) => e.message).join(" ") || "Unable to create the discount." };
    }

    const metaRes = await admin.graphql(
      `#graphql
      mutation SetBundleConfig($m: [MetafieldsSetInput!]!) {
        metafieldsSet(metafields: $m) {
          userErrors { field message }
        }
      }`,
      {
        variables: {
          m: productIds.map((ownerId) => ({
            ownerId, namespace: "bundlekit", key: "config", type: "json",
            value: JSON.stringify({ percentage, handles }),
          })),
        },
      },
    );
    const metaJson = await metaRes.json();
    const metaErrors = metaJson.data?.metafieldsSet?.userErrors ?? [];
    if (metaJson.errors || metaErrors.length) {
      return { error: metaErrors.map((e) => e.message).join(" ") || "Unable to save the bundle data." };
    }

    return { success: true };
  } catch (e) {
    console.error("Error", e);
    return { error: "Something went wrong. Please try again." };
  }
};

export default function Bundles() {
  const { bundles } = useLoaderData();
  const fetcher = useFetcher();
  const [products, setProducts] = useState([]);
  const [editTitle, setEditTitle] = useState("");
  const [editPercentage, setEditPercentage] = useState(10);
  const [editDiscountId, setEditDiscountId] = useState("");
  const busy = fetcher.state !== "idle";

  async function pickProducts() {
    const selected = await window.shopify.resourcePicker({
      type: "product",
      multiple: 4,
      action: "select",
    });
    if (selected) {
      setProducts(selected.map((p) => ({ id: p.id, title: p.title, handle: p.handle })));
    }
  }

  function startEdit(b) {
    setEditTitle(b.title);
    setEditPercentage(b.percentage);
    setEditDiscountId(b.discountId);
    setProducts([]);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function cancelEdit() {
    setEditTitle("");
    setEditPercentage(10);
    setEditDiscountId("");
    setProducts([]);
  }

  return (
    <div style={{ maxWidth: 640, margin: "24px auto", padding: 16, fontFamily: "sans-serif" }}>
      <h1>My bundles</h1>
      {bundles.length === 0 && <p>No bundle yet. Create your first one below.</p>}
      {bundles.map((b) => (
        <div key={b.id} style={{ border: "1px solid #ddd", borderRadius: 8, padding: 12, marginBottom: 12 }}>
          <strong>{b.title}</strong> — {b.percentage}% off — {b.productIds.length} products
          <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
            <button type="button" onClick={() => startEdit(b)}>Edit</button>
            <fetcher.Form method="post">
              <input type="hidden" name="intent" value="delete" />
              <input type="hidden" name="discountId" value={b.discountId} />
              <input type="hidden" name="productIds" value={JSON.stringify(b.productIds)} />
              <button type="submit" onClick={(e) => { if (!confirm("Delete this bundle?")) e.preventDefault(); }}>
                Delete
              </button>
            </fetcher.Form>
          </div>
        </div>
      ))}

      <h1 style={{ marginTop: 32 }}>{editDiscountId ? "Edit bundle" : "Create a bundle"}</h1>
      <fetcher.Form method="post">
        <input type="hidden" name="intent" value="create" />
        <input type="hidden" name="editDiscountId" value={editDiscountId} />
        <label>
          Bundle name
          <input name="title" required value={editTitle} onChange={(e) => setEditTitle(e.target.value)} style={{ display: "block", width: "100%", margin: "4px 0 16px" }} />
        </label>
        <label>
          Discount (%)
          <input name="percentage" type="number" min="1" max="90" required value={editPercentage} onChange={(e) => setEditPercentage(e.target.value)} style={{ display: "block", width: "100%", margin: "4px 0 16px" }} />
        </label>
        <button type="button" onClick={pickProducts}>
          Choose products (2 to 4)
        </button>
        <ul>
          {products.map((p) => (
            <li key={p.id}>{p.title}</li>
          ))}
        </ul>
        {editDiscountId && <p style={{ fontSize: 13, color: "#666" }}>You are editing. Re-choose your 2 to 4 products, then Save.</p>}
        <input type="hidden" name="products" value={JSON.stringify(products)} />
        <button type="submit" disabled={busy || products.length < 2}>
          {busy ? "Saving..." : editDiscountId ? "Save changes" : "Create bundle"}
        </button>
        {editDiscountId && <button type="button" onClick={cancelEdit} style={{ marginLeft: 8 }}>Cancel edit</button>}
      </fetcher.Form>
      {fetcher.data?.error && <p style={{ color: "#b42318" }}>{fetcher.data.error}</p>}
      {fetcher.data?.success && <p style={{ color: "#1a7f37" }}>Done. Add the “Bundle” block in the theme editor (product page).</p>}
    </div>
  );
}