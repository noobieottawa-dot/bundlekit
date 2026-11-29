import { useState } from "react";
import { useFetcher } from "react-router";
import { authenticate } from "../shopify.server";

export const loader = async ({ request }) => {
  await authenticate.admin(request);
  return null;
};

export const action = async ({ request }) => {
  const { admin, session } = await authenticate.admin(request);

  // DEBUG temporaire : test direct du jeton
  console.log("DEBUG session", {
    shop: session.shop,
    expires: session.expires,
    hasRefreshToken: !!session.refreshToken,
  });
  try {
    const test = await fetch(
      `https://${session.shop}/admin/api/2026-01/graphql.json`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Shopify-Access-Token": session.accessToken,
        },
        body: JSON.stringify({ query: "{ shop { name } }" }),
      },
    );
    console.log("DEBUG status", test.status, await test.text());
  } catch (e) {
    console.log("DEBUG fetch error", String(e));
  }

  const form = await request.formData();

  const title = String(form.get("title") || "").trim();
  const percentage = Number(form.get("percentage"));
  let products = [];
  try {
    products = JSON.parse(String(form.get("products") || "[]"));
  } catch {
    products = [];
  }

  if (!title) return { error: "Donnez un nom au pack." };
  if (!Number.isFinite(percentage) || percentage <= 0 || percentage > 90)
    return { error: "La remise doit être entre 1 et 90 %." };
  if (products.length < 2 || products.length > 4)
    return { error: "Choisissez entre 2 et 4 produits." };

  const productIds = products.map((p) => p.id);
  const handles = products.map((p) => p.handle);

  try {
    // 1. Remise automatique
    console.log("STEP 1 : creation de la remise");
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
      console.log("STEP 1 erreurs", JSON.stringify(discountJson));
      return {
        error:
          discountErrors.map((e) => e.message).join(" ") ||
          "Impossible de créer la remise.",
      };
    }

    // 2. Metafield lue par le bloc de thème
    console.log("STEP 2 : metafields");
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
      console.log("STEP 2 erreurs", JSON.stringify(metaJson));
      return {
        error:
          metaErrors.map((e) => e.message).join(" ") ||
          "Impossible d'enregistrer les données du pack.",
      };
    }

    return { success: true };
  } catch (e) {
    if (e instanceof Response) {
      console.error("API Error", e.status, await e.clone().text());
    } else {
      console.error("Erreur", e);
    }
    return { error: "Une erreur est survenue. Vérifiez les logs Render." };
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
      <h1>Créer un pack</h1>
      <fetcher.Form method="post">
        <label>
          Nom du pack
          <input name="title" required style={{ display: "block", width: "100%", margin: "4px 0 16px" }} />
        </label>
        <label>
          Remise (%)
          <input name="percentage" type="number" min="1" max="90" defaultValue="10" required style={{ display: "block", width: "100%", margin: "4px 0 16px" }} />
        </label>
        <button type="button" onClick={pickProducts}>
          Choisir les produits (2 à 4)
        </button>
        <ul>
          {products.map((p) => (
            <li key={p.id}>{p.title}</li>
          ))}
        </ul>
        <input type="hidden" name="products" value={JSON.stringify(products)} />
        <button type="submit" disabled={busy || products.length < 2}>
          {busy ? "Création..." : "Créer le pack"}
        </button>
      </fetcher.Form>
      {fetcher.data?.error && <p style={{ color: "#b42318" }}>{fetcher.data.error}</p>}
      {fetcher.data?.success && (
        <p style={{ color: "#1a7f37" }}>
          Pack créé. Ajoutez le bloc « Bundle » dans l'éditeur de thème (page produit).
        </p>
      )}
    </div>
  );
}