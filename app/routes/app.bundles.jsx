import { useState } from "react";
import { useFetcher } from "react-router";
import { authenticate } from "../shopify.server";

export const loader = async ({ request }) => {
  await authenticate.admin(request);
  return null;
};

export const action = async ({ request }) => {
  const { admin } = await authenticate.admin(request);
  const form = await request.formData();

  const title = String(form.get("title") || "").trim();
  const percentage = Number(form.get("percentage"));
  let products = [];
  try {
    products = JSON.parse(String(form.get("products") || "[]"));
  } catch {
    products = [];
  }

  if (!title) return { error: "Give your bundle a name." };
  if (!Number.isFinite(percentage) || percentage <= 0 || percentage > 90)
    return { error: "The discount must be between 1 and 90%." };
  if (products.length < 2 || products.length > 4)
    return { error: "Choose between 2 and 4 products." };

  const productIds = products.map((p) => p.id);
  const handles = products.map((p) => p.handle);

  try {
    // 1. Automatic discount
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
            combinesWith: {
              orderDiscounts: true,
              productDiscounts: false,
              shippingDiscounts: true,
            },
            metafields: [
              {
                namespace: "$app:bundle",
                key: "config",
                type: "json",
                value: JSON.stringify({ productIds, percentage }),
              },
            ],
          },
        },
      },
    );
    const discountJson = await discountRes.json();
    const discountErrors =
      discountJson.data?.discountAutomaticAppCreate?.userErrors ?? [];
    if (discountErrors.length || discountJson.errors) {
      return {
        error:
          discountErrors.map((e) => e.message).join(" ") ||
          "Unable to create the discount.",
      };
    }

    // 2. Metafield read by the theme block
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
            ownerId,
            namespace: "bundlekit",
            key: "config",
            type: "json",
            value: JSON.stringify({ percentage, handles }),
          })),
        },
      },
    );
    const metaJson = await metaRes.json();
    const metaErrors = metaJson.data?.metafieldsSet?.userErrors ?? [];
    if (metaJson.errors || metaErrors.length) {
      return {
        error:
          metaErrors.map((e) => e.message).join(" ") ||
          "Unable to save the bundle data.",
      };
    }

    return { success: true };
  } catch (e) {
    if (e instanceof Response) {
      console.error("API Error", e.status, await e.clone().text());
    } else {
      console.error("Error", e);
    }
    return { error: "Something went wrong. Please try again." };
  }
};

export default function Bundles() {
  const fetcher = useFetcher();
  const [products, setProducts] = useState([]);
  const busy = fetcher.state !== "idle";

  async function pickProducts() {
    const selected = await shopify.resourcePicker({
      type: "product",
      multiple: 4,
      action: "select",
    });
    if (selected) {
      setProducts(
        selected.map((p) => ({ id: p.id, title: p.title, handle: p.handle })),
      );
    }
  }

  return (
    <div style={{ maxWidth: 520, margin: "24px auto", padding: 16, fontFamily: "sans-serif" }}>
      <h1>Create a bundle</h1>
      <fetcher.Form method="post">
        <label>
          Bundle name
          <input name="title" required style={{ display: "block", width: "100%", margin: "4px 0 16px" }} />
        </label>
        <label>
          Discount (%)
          <input name="percentage" type="number" min="1" max="90" defaultValue="10" required style={{ display: "block", width: "100%", margin: "4px 0 16px" }} />
        </label>
        <button type="button" onClick={pickProducts}>
          Choose products (2 to 4)
        </button>
        <ul>
          {products.map((p) => (
            <li key={p.id}>{p.title}</li>
          ))}
        </ul>
        <input type="hidden" name="products" value={JSON.stringify(products)} />
        <button type="submit" disabled={busy || products.length < 2}>
          {busy ? "Creating..." : "Create bundle"}
        </button>
      </fetcher.Form>
      {fetcher.data?.error && <p style={{ color: "#b42318" }}>{fetcher.data.error}</p>}
      {fetcher.data?.success && (
        <p style={{ color: "#1a7f37" }}>
          Bundle created. Add the “Bundle” block in the theme editor (product page).
        </p>
      )}
    </div>
  );
}