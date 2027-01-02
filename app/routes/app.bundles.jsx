import { useState, useEffect } from "react";
import { useFetcher, useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";

async function runGraphQL(admin, query, variables = {}) {
  const response = await admin.graphql(query, { variables });
  const json = await response.json();
  if (json.errors?.length) {
    console.error("GraphQL errors:", JSON.stringify(json.errors));
    throw new Error(json.errors.map((e) => e.message).join(" "));
  }
  return json.data;
}

function parseConfig(value) {
  if (!value) return {};
  try {
    return typeof value === "string" ? JSON.parse(value) : value;
  } catch {
    return {};
  }
}
async function syncProductConfigs(admin, extraIds = [], override = null) {
  const data = await runGraphQL(admin, `#graphql
    query SyncBundles {
      discountNodes(first: 50) {
        nodes {
          id
          metafields(first: 20) { nodes { namespace key value } }
          discount { ... on DiscountAutomaticApp { title } }
        }
      }
    }`);
  const byProduct = {};
  for (const node of data?.discountNodes?.nodes || []) {
    if (!node.discount) continue;
    if (!node.id.includes("DiscountAutomaticNode")) continue;
    const mf = (node.metafields?.nodes || []).find((m) => m.key === "config" && (m.namespace === "$app:bundle" || m.namespace === "app:bundle" || m.namespace.endsWith("--bundle")));
    const cfg = override && node.id === override.id ? override.config : parseConfig(mf?.value);
    const ids = Array.isArray(cfg.productIds) ? cfg.productIds : [];
    for (const pid of ids) {
      if (!byProduct[pid]) byProduct[pid] = [];
      byProduct[pid].push({ ...cfg, discountId: node.id, title: node.discount.title });
    }
  }
  const allIds = [...new Set([...Object.keys(byProduct), ...extraIds])];
    const handleData = allIds.length ? await runGraphQL(admin, `query($ids:[ID!]!){nodes(ids:$ids){... on Product{id handle}}}`, { ids: allIds }) : null;
  const handleMap = {};
  for (const n of handleData?.nodes || []) if (n?.id) handleMap[n.id] = n.handle;
  for (const list of Object.values(byProduct)) for (const c of list) c.handles = (c.productIds || []).map((id) => handleMap[id]).filter(Boolean);
  const metafields = [];
  for (const pid of allIds) {
    const list = byProduct[pid] || [];
    metafields.push({ ownerId: pid, namespace: "bundlekit", key: "configs", type: "json", value: JSON.stringify(list) });
    metafields.push({ ownerId: pid, namespace: "bundlekit", key: "config", type: "json", value: JSON.stringify(list[0] || { percentage: 0, handles: [] }) });
  }
  for (let i = 0; i < metafields.length; i += 25) {
    await runGraphQL(admin, `#graphql
      mutation SyncMeta($metafields: [MetafieldsSetInput!]!) {
        metafieldsSet(metafields: $metafields) { userErrors { field message } }
      }`, { metafields: metafields.slice(i, i + 25) });
  }
}

export const loader = async ({ request }) => {
  const { admin, session } = await authenticate.admin(request);
  try {
    const data = await runGraphQL(
      admin,
      `#graphql
      query ListBundles {
        discountNodes(first: 50) {
          nodes {
            id
            metafields(first: 20) {
              nodes {
                namespace
                key
                value
              }
            }
            discount {
              ... on DiscountAutomaticApp {
                title
                discountId
              }
            }
          }
        }
      }`
    );
    const nodes = data?.discountNodes?.nodes || [];
    const rawBundles = [];
    for (const node of nodes) {
      const discount = node.discount;
      if (!discount) continue;
      if (!node.id.includes("DiscountAutomaticNode")) continue;
      const metafields = node.metafields?.nodes || [];
      const configMetafield = metafields.find(
        (m) =>
          m.key === "config" &&
          (m.namespace === "$app:bundle" ||
            m.namespace === "app:bundle" ||
            m.namespace.endsWith("--bundle"))
      );
      const config = parseConfig(configMetafield?.value);
      const productIds = Array.isArray(config.productIds) ? config.productIds : [];
      rawBundles.push({
        id: node.id,
        discountId: node.id,
        title: discount.title,
        percentage: Number(config.percentage) || 0,
        discountType: ["percentage", "fixed_amount", "fixed_price"].includes(config.discountType) ? config.discountType : "percentage",
        productIds,
       bundleType: config.bundleType === "mix_match" || config.bundleType === "quantity" || config.bundleType === "buy_x_get_y" || config.bundleType === "upsell" ? config.bundleType : "fixed",
        blockTitle: config.blockTitle || "",
                blockColor: config.blockColor || "#7c3aed",
                blockText: config.blockText || "",
                buttonText: config.buttonText || "",
        blockBgColor: config.blockBgColor || "#ffffff",
                showBadge: config.showBadge !== false,
        blockRadius: config.blockRadius ?? 10,
                showProgress: config.showProgress !== false,
        showCountdown: config.showCountdown === true,
        offerEndDate: config.offerEndDate || "",
        minItems: Number(config.minItems) || productIds.length,
              tiers: Array.isArray(config.tiers) ? config.tiers : [],
              giftProductIds: Array.isArray(config.giftProductIds) ? config.giftProductIds : [],
      buyQuantity: Number(config.buyQuantity) || 0,
      getQuantity: Number(config.getQuantity) || 0,
      giftDiscountType: ["percentage", "fixed_amount", "fixed_price"].includes(config.giftDiscountType) ? config.giftDiscountType : "percentage",
      automaticGift: config.automaticGift === true, allowDiscountCodes: config.allowDiscountCodes !== false,
      giftProducts: [],
        products: [],
      });
    }
      const allProductIds = [...new Set(rawBundles.flatMap((b) => [...b.productIds, ...(b.giftProductIds || [])]))];
    let productMap = {};
    if (allProductIds.length) {
      const productData = await runGraphQL(
        admin,
        `#graphql
        query GetBundleProducts($ids: [ID!]!) {
          nodes(ids: $ids) {
            ... on Product {
              id
              title
              handle
              status
              tracksInventory
              totalInventory
              variants(first: 1) {
                nodes {
                  inventoryItem {
                    measurement { weight { value unit } }
                  }
                }
              }
            }
          }
        }`,
        { ids: allProductIds }
      );
      for (const product of productData?.nodes || []) {
        if (product) {
          const wObj = product.variants?.nodes?.[0]?.inventoryItem?.measurement?.weight;
          let weightLb = 0;
          if (wObj && typeof wObj.value === "number") {
            if (wObj.unit === "KILOGRAMS") weightLb = wObj.value * 2.20462;
            else if (wObj.unit === "GRAMS") weightLb = wObj.value / 453.592;
            else if (wObj.unit === "OUNCES") weightLb = wObj.value / 16;
            else weightLb = wObj.value;
          }
          productMap[product.id] = { id: product.id, title: product.title, handle: product.handle, weightLb, status: product.status, tracksInventory: product.tracksInventory, totalInventory: product.totalInventory };
        }
      }
    }
    const bundles = rawBundles.map((bundle) => {
      const products = bundle.productIds.map((id) => productMap[id]).filter(Boolean);
          const giftProducts = (bundle.giftProductIds || []).map((id) => productMap[id]).filter(Boolean);
      const totalWeightLb = products.reduce((sum, pr) => sum + (Number(pr.weightLb) || 0), 0);
      const outOfStock = products.filter((pr) => pr.tracksInventory && Number(pr.totalInventory) <= 0);
      const inactive = products.filter((pr) => pr.status && pr.status !== "ACTIVE");
     return { ...bundle, products, giftProducts, totalWeightLb, outOfStockTitles: outOfStock.map((pr) => pr.title), inactiveTitles: inactive.map((pr) => pr.title) };
    });
    return { bundles, shop: session.shop };
  } catch (error) {
    console.error("List bundles error:", error);
    return { bundles: [], loaderError: error.message };
  }
};

export const action = async ({ request }) => {
  const { admin } = await authenticate.admin(request);
  const form = await request.formData();
  const intent = String(form.get("intent") || "create");

  if (intent === "bulk_update") {
    let ids = [];
    try { ids = JSON.parse(String(form.get("ids") || "[]")); } catch { ids = []; }
    const percentage = Number(form.get("percentage"));
    if (!ids.length) return { error: "Select at least 1 bundle." };
    if (!Number.isFinite(percentage) || percentage < 1 || percentage > 90) {
      return { error: "The discount must be between 1 and 90%." };
    }
    try {
      const data = await runGraphQL(admin, `#graphql
        query BulkBundles {
          discountNodes(first: 50) {
            nodes {
              id
              metafields(first: 20) { nodes { namespace key value } }
              discount { ... on DiscountAutomaticApp { title } }
            }
          }
        }`);
      let updated = 0;
      for (const node of data?.discountNodes?.nodes || []) {
        if (!ids.includes(node.id)) continue;
        if (!node.id.includes("DiscountAutomaticNode")) continue;
        const mf = (node.metafields?.nodes || []).find((m) => m.key === "config" && (m.namespace === "$app:bundle" || m.namespace === "app:bundle" || m.namespace.endsWith("--bundle")));
        const config = parseConfig(mf?.value);
        const productIds = Array.isArray(config.productIds) ? config.productIds : [];
        if (!productIds.length) continue;
        if (config.bundleType === "quantity" || config.bundleType === "buy_x_get_y" || config.bundleType === "upsell" || (config.discountType && config.discountType !== "percentage")) continue;
        const newConfig = { ...config, percentage };
        const upd = await runGraphQL(admin, `#graphql
          mutation BulkUpdate($id: ID!, $automaticAppDiscount: DiscountAutomaticAppInput!) {
            discountAutomaticAppUpdate(id: $id, automaticAppDiscount: $automaticAppDiscount) {
              userErrors { field message }
            }
          }`, {
          id: node.id,
          automaticAppDiscount: {
            title: node.discount?.title || "Bundle",
            functionHandle: "bundle-discount",
            discountClasses: ["PRODUCT"],
            combinesWith: { orderDiscounts: (typeof allowDiscountCodes !== "undefined" ? allowDiscountCodes : config.allowDiscountCodes !== false), productDiscounts: true, shippingDiscounts: true },
            metafields: [{ namespace: "$app:bundle", key: "config", type: "json", value: JSON.stringify(newConfig) }],
          },
        });
        if (upd.discountAutomaticAppUpdate?.userErrors?.length) continue;
        await runGraphQL(admin, `#graphql
          mutation BulkMeta($metafields: [MetafieldsSetInput!]!) {
            metafieldsSet(metafields: $metafields) { userErrors { field message } }
          }`, {
          metafields: productIds.map((ownerId) => ({
            ownerId,
            namespace: "bundlekit",
            key: "config",
            type: "json",
            value: JSON.stringify({ percentage, handles: config.handles || [], bundleType: config.bundleType || "fixed", minItems: config.minItems || productIds.length }),
          })),
        });
        updated++;
      }
       await syncProductConfigs(admin);
      return { success: true, message: updated + " bundle(s) updated to " + percentage + "%." };
    } catch (e) {
      return { error: e.message || "Bulk update failed." };
    }
  }

  if (intent === "bulk_delete") {
    let ids = [];
    try { ids = JSON.parse(String(form.get("ids") || "[]")); } catch { ids = []; }
    if (!ids.length) return { error: "Select at least 1 bundle." };
    try {
      const data = await runGraphQL(admin, `#graphql
        query BulkDeleteBundles {
          discountNodes(first: 50) {
            nodes {
              id
              metafields(first: 20) { nodes { namespace key value } }
              discount { ... on DiscountAutomaticApp { title } }
            }
          }
        }`);
      let deleted = 0;
      let deletedProductIds = [];
      for (const node of data?.discountNodes?.nodes || []) {
        if (!ids.includes(node.id)) continue;
        if (!node.id.includes("DiscountAutomaticNode")) continue;
        const mf = (node.metafields?.nodes || []).find((m) => m.key === "config" && (m.namespace === "$app:bundle" || m.namespace === "app:bundle" || m.namespace.endsWith("--bundle")));
        const config = parseConfig(mf?.value);
        const productIds = Array.isArray(config.productIds) ? config.productIds : [];
        const del = await runGraphQL(admin, `#graphql
          mutation BulkDeleteOne($id: ID!) {
            discountAutomaticDelete(id: $id) { deletedAutomaticDiscountId userErrors { field message } }
          }`, { id: node.id });
        if (del.discountAutomaticDelete?.userErrors?.length) continue;
        if (!del.discountAutomaticDelete?.deletedAutomaticDiscountId) continue;
        if (productIds.length) {
          await runGraphQL(admin, `#graphql
            mutation BulkDeleteMeta($metafields: [MetafieldsSetInput!]!) {
              metafieldsSet(metafields: $metafields) { userErrors { field message } }
            }`, {
            metafields: productIds.map((ownerId) => ({
              ownerId, namespace: "bundlekit", key: "config", type: "json",
              value: JSON.stringify({ percentage: 0, handles: [] }),
            })),
          });
         deletedProductIds.push(...productIds);
        } 
        deleted++;
      }
      await syncProductConfigs(admin, deletedProductIds);
      return { success: true, deleted: true, message: deleted + " bundle(s) deleted." };
    } catch (e) {
      return { error: e.message || "Bulk delete failed." };
    }
  }

  if (intent === "delete") {
    const discountId = String(form.get("discountId") || "");
    let productIds = [];
    try { productIds = JSON.parse(String(form.get("productIds") || "[]")); } catch { productIds = []; }
    if (!discountId) return { error: "Missing discount ID." };
    try {
      const deleteData = await runGraphQL(
        admin,
        `#graphql
        mutation DeleteBundle($id: ID!) {
          discountAutomaticDelete(id: $id) {
            deletedAutomaticDiscountId
            userErrors { field message }
          }
        }`,
        { id: discountId }
      );
      const result = deleteData.discountAutomaticDelete;
      if (result.userErrors?.length) {
        return { error: result.userErrors.map((e) => e.message).join(" ") };
      }
      if (!result.deletedAutomaticDiscountId) {
        return { error: "Shopify did not confirm the deletion." };
      }
      if (productIds.length) {
        const clearData = await runGraphQL(
          admin,
          `#graphql
          mutation ClearBundleMeta($metafields: [MetafieldsSetInput!]!) {
            metafieldsSet(metafields: $metafields) {
              userErrors { field message }
            }
          }`,
          {
            metafields: productIds.map((ownerId) => ({
              ownerId,
              namespace: "bundlekit",
              key: "config",
              type: "json",
              value: JSON.stringify({ percentage: 0, handles: [] }),
            })),
          }
        );
        const errors = clearData.metafieldsSet.userErrors || [];
        if (errors.length) {
          return { error: "Discount deleted, but product data could not be fully cleaned: " + errors.map((e) => e.message).join(" ") };
        }
      }
      await syncProductConfigs(admin, productIds);
      return { success: true, deleted: true, message: "Bundle deleted successfully." };
    } catch (error) {
      console.error("Delete bundle error:", error);
      return { error: error.message || "Unable to delete this bundle." };
    }
  }

  const title = String(form.get("title") || "").trim();
  const percentage = Number(form.get("percentage"));
  const rawBundleType = String(form.get("bundleType") || "fixed"); const bundleType = rawBundleType === "mix_match" || rawBundleType === "quantity" || rawBundleType === "buy_x_get_y" || rawBundleType === "upsell" ? rawBundleType : "fixed";
  const blockTitle = String(form.get("blockTitle") || "").trim();
  const blockColor = String(form.get("blockColor") || "#7c3aed").trim();
  const blockText = String(form.get("blockText") || "").trim();
 const buttonText = String(form.get("buttonText") || "").trim();
  const blockBgColor = String(form.get("blockBgColor") || "#ffffff").trim();
    const showBadge = form.get("showBadge") === "true";
    const showProgress = form.get("showProgress") === "true";
  const showCountdown = form.get("showCountdown") === "true";
  const offerEndDate = String(form.get("offerEndDate") || "");
  const blockRadius = Number(form.get("blockRadius") || 10);
  const minItems = Number(form.get("minItems") || 0);
    const buyQuantity = Number(form.get("buyQuantity") || 0);
  const getQuantity = Number(form.get("getQuantity") || 0);
    const giftDiscountType = ["percentage", "fixed_amount", "fixed_price"].includes(form.get("giftDiscountType")) ? form.get("giftDiscountType") : "percentage";
  const discountType = ["percentage", "fixed_amount", "fixed_price"].includes(form.get("discountType")) ? form.get("discountType") : "percentage";
  const automaticGift = form.get("automaticGift") === "true";
  const allowDiscountCodes = form.get("allowDiscountCodes") === "true";
  const editDiscountId = String(form.get("editDiscountId") || "");
  let products = [];
  let oldProductIds = [];
  try { products = JSON.parse(String(form.get("products") || "[]")); } catch { products = []; }
  try { oldProductIds = JSON.parse(String(form.get("oldProductIds") || "[]")); } catch { oldProductIds = []; }
let tiers = [];
try { tiers = JSON.parse(String(form.get("tiers") || "[]")); } catch { tiers = []; }
tiers = Array.isArray(tiers) ? tiers.map((t) => ({ quantity: Number(t.quantity), percentage: Number(t.percentage), discountType: ["percentage", "fixed_amount", "fixed_price"].includes(t.discountType) ? t.discountType : "percentage" })).filter((t) => Number.isInteger(t.quantity) && t.quantity >= 2 && (t.discountType === "fixed_price" ? t.percentage >= 0 : t.discountType === "fixed_amount" ? t.percentage > 0 : t.percentage >= 1 && t.percentage <= 90)).sort((a, b) => a.quantity - b.quantity) : [];
    let giftProducts = [];
  try { giftProducts = JSON.parse(String(form.get("giftProducts") || "[]")); } catch { giftProducts = []; }
  if (!title) return { error: "Give your bundle a name." };
      const giftValueValid = bundleType !== "buy_x_get_y"
    ? (bundleType === "quantity" || discountType === "fixed_price" ? percentage >= 0 : discountType === "fixed_amount" ? percentage > 0 : percentage >= 1 && percentage <= 90)
    : giftDiscountType === "percentage"
      ? percentage >= 1 && percentage <= 100
      : giftDiscountType === "fixed_amount"
        ? percentage > 0
        : percentage >= 0;
  if (!Number.isFinite(percentage) || !giftValueValid) {
    return { error: bundleType === "buy_x_get_y" ? "Check the gift discount value." : "The discount must be between 1 and 90%." };
  }
        if ((bundleType === "quantity" || bundleType === "buy_x_get_y" ? products.length < 1 : products.length < 2) || products.length > 30) {
          return { error: bundleType === "quantity" ? "Choose 1 product for quantity tiers." : bundleType === "buy_x_get_y" ? "Choose between 1 and 30 products to buy." : "Choose between 2 and 30 products." };
  }
  if (bundleType === "mix_match") {
    if (!Number.isInteger(minItems) || minItems < 2 || minItems > products.length) {
      return { error: "For Mix & Match, choose a number between 2 and " + products.length + "." };
    }
  }
  if (bundleType === "quantity" && tiers.length < 1) {
    return { error: "Add at least 1 quantity tier, for example Buy 2 save 10%." };
  }
    if (bundleType === "buy_x_get_y") {
    if (!Array.isArray(giftProducts) || giftProducts.length < 1 || giftProducts.length > 30) {
      return { error: "Choose between 1 and 30 gift products." };
    }
    if (!Number.isInteger(buyQuantity) || buyQuantity < 1 || buyQuantity > 30 || !Number.isInteger(getQuantity) || getQuantity < 1 || getQuantity > 30) {
      return { error: "For Buy X Get Y, Buy and Get must be between 1 and 30." };
    }
    }
  const productIds = products.map((p) => p.id);
  const handles = products.map((p) => p.handle);
    const giftProductIds = giftProducts.map((p) => p.id);
  const giftHandles = giftProducts.map((p) => p.handle);
  const config = { title, productIds, percentage, discountType, bundleType, blockTitle, blockColor, blockText, buttonText, blockBgColor, showBadge, blockRadius, showProgress, showCountdown, offerEndDate, tiers: bundleType === "quantity" ? tiers : [], minItems: bundleType === "mix_match" ? minItems : productIds.length, giftProductIds: bundleType === "buy_x_get_y" ? giftProductIds : [], giftHandles: bundleType === "buy_x_get_y" ? giftHandles : [], buyQuantity: bundleType === "buy_x_get_y" ? buyQuantity : 0, getQuantity: bundleType === "buy_x_get_y" ? getQuantity : 0, giftDiscountType: bundleType === "buy_x_get_y" ? giftDiscountType : "percentage", automaticGift: bundleType === "buy_x_get_y" ? automaticGift : false, allowDiscountCodes };
  try {
    if (editDiscountId) {
      const updateData = await runGraphQL(
        admin,
        `#graphql
        mutation UpdateBundle($id: ID!, $automaticAppDiscount: DiscountAutomaticAppInput!) {
          discountAutomaticAppUpdate(id: $id, automaticAppDiscount: $automaticAppDiscount) {
            automaticAppDiscount { title discountId }
            userErrors { field message }
          }
        }`,
        {
          id: editDiscountId,
          automaticAppDiscount: {
            title,
            functionHandle: "bundle-discount",
            discountClasses: ["PRODUCT"],
            combinesWith: { orderDiscounts: (typeof allowDiscountCodes !== "undefined" ? allowDiscountCodes : config.allowDiscountCodes !== false), productDiscounts: true, shippingDiscounts: true },
            metafields: [{ namespace: "$app:bundle", key: "config", type: "json", value: JSON.stringify(config) }],
          },
        }
      );
      const updateResult = updateData.discountAutomaticAppUpdate;
      if (updateResult.userErrors?.length) {
        return { error: updateResult.userErrors.map((e) => e.message).join(" ") };
      }
      if (!updateResult.automaticAppDiscount) {
        return { error: "Shopify could not update this bundle." };
      }
    } else {
      const createData = await runGraphQL(
        admin,
        `#graphql
        mutation CreateBundle($automaticAppDiscount: DiscountAutomaticAppInput!) {
          discountAutomaticAppCreate(automaticAppDiscount: $automaticAppDiscount) {
            automaticAppDiscount { discountId title }
            userErrors { field message }
          }
        }`,
        {
          automaticAppDiscount: {
            title,
            functionHandle: "bundle-discount",
            startsAt: new Date().toISOString(),
            discountClasses: ["PRODUCT"],
            combinesWith: { orderDiscounts: (typeof allowDiscountCodes !== "undefined" ? allowDiscountCodes : config.allowDiscountCodes !== false), productDiscounts: true, shippingDiscounts: true },
            metafields: [{ namespace: "$app:bundle", key: "config", type: "json", value: JSON.stringify(config) }],
          },
        }
      );
      const createResult = createData.discountAutomaticAppCreate;
      if (createResult.userErrors?.length) {
        return { error: createResult.userErrors.map((e) => e.message).join(" ") };
      }
      if (!createResult.automaticAppDiscount) {
        return { error: "Unable to create the discount." };
      }
    }

    const removedProductIds = oldProductIds.filter((id) => !productIds.includes(id));
    if (removedProductIds.length) {
      const clearData = await runGraphQL(
        admin,
        `#graphql
        mutation ClearOldProducts($metafields: [MetafieldsSetInput!]!) {
          metafieldsSet(metafields: $metafields) {
            userErrors { field message }
          }
        }`,
        {
          metafields: removedProductIds.map((ownerId) => ({
            ownerId,
            namespace: "bundlekit",
            key: "config",
            type: "json",
            value: JSON.stringify({ percentage: 0, handles: [] }),
          })),
        }
      );
      const errors = clearData.metafieldsSet.userErrors || [];
      if (errors.length) {
        return { error: "Bundle saved, but old product data could not be fully cleaned: " + errors.map((e) => e.message).join(" ") };
      }
    }

    const metaData = await runGraphQL(
      admin,
      `#graphql
      mutation SetBundleConfig($metafields: [MetafieldsSetInput!]!) {
        metafieldsSet(metafields: $metafields) {
          userErrors { field message }
        }
      }`,
      {
        metafields: productIds.map((ownerId) => ({
          ownerId,
          namespace: "bundlekit",
          key: "config",
          type: "json",
       value: JSON.stringify({ percentage, handles, bundleType, blockTitle, blockColor, blockText, buttonText, blockBgColor, showBadge, blockRadius, showProgress, showCountdown, offerEndDate, tiers: bundleType === "quantity" ? tiers : [], minItems: bundleType === "mix_match" ? minItems : handles.length, giftHandles: bundleType === "buy_x_get_y" ? giftHandles : [], buyQuantity: bundleType === "buy_x_get_y" ? buyQuantity : 0, getQuantity: bundleType === "buy_x_get_y" ? getQuantity : 0, giftDiscountType: bundleType === "buy_x_get_y" ? giftDiscountType : "percentage", automaticGift: bundleType === "buy_x_get_y" ? automaticGift : false }),
        })),
      }
    );
    const metaErrors = metaData.metafieldsSet.userErrors || [];
    if (metaErrors.length) {
      return { error: metaErrors.map((e) => e.message).join(" ") };
    }

   await syncProductConfigs(admin, [...productIds, ...removedProductIds], editDiscountId ? { id: editDiscountId, config } : null);
    return { success: true, message: editDiscountId ? "Bundle updated successfully." : "Bundle created successfully." };
  } catch (error) {
    console.error("Bundle action error:", error);
    return { error: error.message || "Something went wrong. Please try again." };
  }
};

export default function Bundles() {
  const { bundles, loaderError, shop } = useLoaderData();
  const fetcher = useFetcher();
  const [products, setProducts] = useState([]);
  const [editTitle, setEditTitle] = useState("");
  const [blockTitle, setBlockTitle] = useState("");
  const [blockColor, setBlockColor] = useState("#7c3aed");
  const [blockText, setBlockText] = useState("");
  const [buttonText, setButtonText] = useState("");
const [blockBgColor, setBlockBgColor] = useState("#ffffff");
  const [showBadge, setShowBadge] = useState(true);
  const [allowDiscountCodes, setAllowDiscountCodes] = useState(true);
const [blockRadius, setBlockRadius] = useState(10); 
    const [showProgress, setShowProgress] = useState(true);
  const [showCountdown, setShowCountdown] = useState(false);
  const [offerEndDate, setOfferEndDate] = useState("");
  const [editPercentage, setEditPercentage] = useState(10);
  const [bundleType, setBundleType] = useState("fixed");
  const [minItems, setMinItems] = useState(3);
  const [giftProducts, setGiftProducts] = useState([]);
  const [buyQuantity, setBuyQuantity] = useState(2);
  const [getQuantity, setGetQuantity] = useState(1);
    const [giftDiscountType, setGiftDiscountType] = useState("percentage");
  const [discountType, setDiscountType] = useState("percentage");
  const [automaticGift, setAutomaticGift] = useState(false);
 const [tiers, setTiers] = useState([
    { quantity: 2, percentage: 10, discountType: "percentage" },
    { quantity: 3, percentage: 15, discountType: "percentage" },
    { quantity: 4, percentage: 20, discountType: "percentage" },
    { quantity: 5, percentage: 25, discountType: "percentage" },
    { quantity: 10, percentage: 30, discountType: "percentage" },
  ]);
    function updateTier(index, field, value) {
    setTiers(tiers.map((tier, i) => (i === index ? { ...tier, [field]: field === "discountType" ? value : Number(value) } : tier)));
  }
  function addTier() {
        const lastTier = tiers[tiers.length - 1] || { quantity: 1, percentage: 5 }; setTiers([...tiers, { quantity: Number(lastTier.quantity || 1) + 1, percentage: Math.min(90, Number(lastTier.percentage || 5) + 5), discountType: "percentage" }]);
  }
  function removeTier(index) {
    setTiers(tiers.filter((_, i) => i !== index));
  }
  const [editDiscountId, setEditDiscountId] = useState("");
  const [oldProductIds, setOldProductIds] = useState([]);
  const [selected, setSelected] = useState([]);
  const [bulkPercentage, setBulkPercentage] = useState(10);
  function toggleOne(id) {
    if (selected.includes(id)) {
      setSelected(selected.filter((x) => x !== id));
    } else {
      setSelected([...selected, id]);
    }
  }
  function toggleAll() {
    if (selected.length === bundles.length) {
      setSelected([]);
    } else {
      setSelected(bundles.map((b) => b.id));
    }
  }
  const busy = fetcher.state !== "idle";

  useEffect(() => {
    if (fetcher.data?.success && fetcher.state === "idle") {
      setEditTitle("");
      setBlockTitle("");
            setBlockColor("#7c3aed");
            setBlockText("");
            setButtonText("");
      setBlockBgColor("#ffffff");
            setShowBadge(true);
      setBlockRadius(10);
            setShowProgress(true);
      setShowCountdown(false);
      setOfferEndDate("");
      setAllowDiscountCodes(true);
      setSelected([]);
      setEditPercentage(10);
      setBundleType("fixed");
      setMinItems(3);
      setTiers([{ quantity: 2, percentage: 10, discountType: "percentage" }, { quantity: 3, percentage: 15, discountType: "percentage" }, { quantity: 4, percentage: 20, discountType: "percentage" }, { quantity: 5, percentage: 25, discountType: "percentage" }, { quantity: 10, percentage: 30, discountType: "percentage" }]);
      setEditDiscountId("");
      setOldProductIds([]);
      setProducts([]);
            setGiftProducts([]);
      setBuyQuantity(2);
      setGetQuantity(1);
     setGiftDiscountType("percentage");
      setDiscountType("percentage");
      setAutomaticGift(false);
    }
  }, [fetcher.data, fetcher.state]);

  async function pickProducts() {
    const picked = await window.shopify.resourcePicker({
      type: "product",
      multiple: 30,
      action: "select",
    });
    if (picked) {
      setProducts(picked.map((p) => ({ id: p.id, title: p.title, handle: p.handle })));
    }
  }
    async function pickGiftProducts() {
    const picked = await window.shopify.resourcePicker({
      type: "product",
      multiple: 30,
      action: "select",
    });
    if (picked) {
      setGiftProducts(picked.map((p) => ({ id: p.id, title: p.title, handle: p.handle })));
    }
    }

  function startEdit(bundle) {
    setEditTitle(bundle.title);
    setBlockTitle(bundle.blockTitle || "");
        setBlockColor(bundle.blockColor || "#7c3aed");
        setBlockText(bundle.blockText || "");
        setButtonText(bundle.buttonText || "");
    setBlockBgColor(bundle.blockBgColor || "#ffffff");
        setShowBadge(bundle.showBadge !== false);
    setBlockRadius(bundle.blockRadius ?? 10);
        setShowProgress(bundle.showProgress !== false);
    setShowCountdown(bundle.showCountdown === true);
    setOfferEndDate(bundle.offerEndDate || "");
    setEditPercentage(bundle.percentage ?? 10);
    setBundleType(bundle.bundleType || "fixed");
    setMinItems(bundle.minItems || bundle.productIds.length || 3);
        setTiers(bundle.tiers && bundle.tiers.length ? bundle.tiers : [{ quantity: 2, percentage: 10 }, { quantity: 3, percentage: 15 }, { quantity: 4, percentage: 20 }, { quantity: 5, percentage: 25 }, { quantity: 10, percentage: 30 }]);
    setEditDiscountId(bundle.discountId);
    setOldProductIds(bundle.productIds || []);
    setProducts(bundle.products || []);
        setGiftProducts(bundle.giftProducts || []);
    setBuyQuantity(bundle.buyQuantity || 2);
    setGetQuantity(bundle.getQuantity || 1);
   setGiftDiscountType(bundle.giftDiscountType || "percentage");
    setDiscountType(bundle.discountType || "percentage");
    setAutomaticGift(bundle.automaticGift === true);
    setAllowDiscountCodes(bundle.allowDiscountCodes !== false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function cancelEdit() {
    setEditTitle("");
    setBlockTitle("");
        setBlockColor("#7c3aed");
        setBlockText("");
        setButtonText("");
    setBlockBgColor("#ffffff");
        setShowBadge(true);
    setBlockRadius(10);
        setShowProgress(true);
    setShowCountdown(false);
    setOfferEndDate("");
    setEditPercentage(10);
    setBundleType("fixed");
    setMinItems(3);
        setTiers([{ quantity: 2, percentage: 10 }, { quantity: 3, percentage: 15 }, { quantity: 4, percentage: 20 }, { quantity: 5, percentage: 25 }, { quantity: 10, percentage: 30 }]);
    setEditDiscountId("");
    setOldProductIds([]);
    setProducts([]);
        setGiftProducts([]);
    setBuyQuantity(2);
    setGetQuantity(1);
    setGiftDiscountType("percentage");
    setDiscountType("percentage");
    setAutomaticGift(false);
  }

  return (
    <div style={{ maxWidth: 720, margin: "0 auto", padding: "0 16px 32px", fontFamily: "sans-serif", background: "#f6f4ff", minHeight: "100vh" }}>
      <div style={{ background: "linear-gradient(135deg, #7c3aed 0%, #4f46e5 50%, #2563eb 100%)", borderRadius: "0 0 16px 16px", padding: "24px 20px", color: "#fff", margin: "0 -16px 20px" }}>
          <h1 style={{ margin: 0, fontSize: 28 }}>My bundles</h1>
          <p style={{ margin: "8px 0 0", opacity: 0.9, fontSize: 14 }}>Create packs your customers love - and sell more.</p>
        </div>
      {selected.length > 0 && (
        <div style={{ border: "1px solid #c4b5fd", borderRadius: 12, padding: 14, marginBottom: 14, background: "#fff", boxShadow: "0 4px 16px rgba(124,58,237,0.10)" }}>
          <p style={{ margin: "0 0 8px 0" }}>{selected.length} bundle(s) selected</p>
          <label>
            New %{" "}
            <input type="number" min="1" max="90" value={bulkPercentage} onChange={(e) => setBulkPercentage(e.target.value)} style={{ width: 70 }} />
          </label>
          <fetcher.Form method="post" style={{ marginTop: 8, display: "flex", gap: 8 }}>
            <input type="hidden" name="intent" value="bulk_update" />
            <input type="hidden" name="ids" value={JSON.stringify(selected)} />
            <input type="hidden" name="percentage" value={bulkPercentage} />
            <button type="submit" disabled={busy} style={{ background: "linear-gradient(135deg,#7c3aed,#2563eb)", color: "#fff", border: "none", borderRadius: 8, padding: "8px 14px", fontWeight: 600, cursor: "pointer" }}>Apply to selected</button>
          </fetcher.Form>
          <fetcher.Form method="post" style={{ marginTop: 8 }}>
            <input type="hidden" name="intent" value="bulk_delete" />
            <input type="hidden" name="ids" value={JSON.stringify(selected)} />
            <button type="submit" disabled={busy} style={{ background: "#fff", color: "#dc2626", border: "1px solid #fca5a5", borderRadius: 8, padding: "8px 14px", fontWeight: 600, cursor: "pointer" }} onClick={(e) => { if (!confirm("Delete selected bundles?")) e.preventDefault(); }}>Delete selected</button>
          </fetcher.Form>
        </div>
      )}
      {loaderError && <p style={{ color: "#b42318" }}>Unable to load bundles: {loaderError}</p>}
      {bundles.length === 0 && <p>No bundle yet. Create your first one below.</p>}
      {bundles.map((b) => (
        <div key={b.id} style={{ border: "1px solid #e9e5ff", borderRadius: 14, padding: 16, marginBottom: 14, background: "#fff", boxShadow: "0 4px 16px rgba(124,58,237,0.08)" }}>
          <input type="checkbox" checked={selected.includes(b.id)} onChange={() => toggleOne(b.id)} />
          <strong>{b.title}</strong>
          <p style={{ margin: "6px 0" }}>
           {b.bundleType === "buy_x_get_y" ? b.giftDiscountType === "fixed_amount" ? `Gift -$${b.percentage} off` : b.giftDiscountType === "fixed_price" ? `Gift at $${b.percentage}` : `${b.percentage}% off gift` : b.bundleType === "quantity" && b.tiers?.length ? b.tiers.map((t) => t.discountType === "fixed_amount" ? `Buy ${t.quantity} save $${t.percentage}` : t.discountType === "fixed_price" ? `Buy ${t.quantity} fixed price $${t.percentage}` : `Buy ${t.quantity} save ${t.percentage}%`).join(" · ") : b.discountType === "fixed_amount" ? `Save $${b.percentage}` : b.discountType === "fixed_price" ? `Fixed price $${b.percentage}` : b.percentage ? `${b.percentage}% off` : "Percentage unavailable"}
            {" — "}
            {b.bundleType === "mix_match" ? `Mix & Match - Choose ${b.minItems} out of ${b.productIds.length}` : b.bundleType === "quantity" ? `Quantity tiers - ${b.productIds.length} product${b.productIds.length > 1 ? "s" : ""}` : b.bundleType === "buy_x_get_y" ? `Buy X Get Y - Buy ${b.buyQuantity}, get ${b.getQuantity} gift${b.getQuantity > 1 ? "s" : ""}${b.automaticGift ? ", automatic" : ""}` : b.bundleType === "upsell" ? `Upsell / Cross-sell - 1 trigger + ${b.productIds.length - 1} offered` : `Fixed - ${b.productIds.length} products`}
          </p>
          <p style={{ margin: "6px 0", fontSize: 13, color: (Number(b.totalWeightLb) || 0) === 0 ? "#666" : "#1a7f37" }}>
            {(Number(b.totalWeightLb) || 0) === 0
              ? "Total weight: 0.0 lb - Check product weights in Shopify > Products > Shipping"
              : b.bundleType === "mix_match"
                ? `Total weight (all ${b.productIds.length} products): ${Number(b.totalWeightLb).toFixed(1)} lb`
                : `Total weight: ${Number(b.totalWeightLb).toFixed(1)} lb`}
          </p>
          <p style={{ margin: "6px 0", fontSize: 13, color: (b.outOfStockTitles?.length || b.inactiveTitles?.length) ? "#b45309" : "#1a7f37" }}>
            {b.outOfStockTitles?.length
              ? `Stock: Out of stock - ${b.outOfStockTitles.join(", ")} has 0 left. This bundle should not sell.`
              : b.inactiveTitles?.length
                ? `Stock: Not active - ${b.inactiveTitles.join(", ")} is not active.`
                : "Stock: In stock"}
          </p>
          <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
            <button type="button" onClick={() => startEdit(b)} style={{ background: "#ede9fe", color: "#6d28d9", border: "1px solid #c4b5fd", borderRadius: 8, padding: "7px 14px", fontWeight: 600, cursor: "pointer" }}>Edit</button><button type="button" onClick={() => { const link="https://"+shop+"/apps/bundlekit?pack="+encodeURIComponent(b.title); navigator.clipboard.writeText(link); alert("Landing link copied: "+link); }} style={{ background: "#ede9fe", color: "#6d28d9", border: "1px solid #c4b5fd", borderRadius: 8, padding: "7px 14px", fontWeight: 600, cursor: "pointer", marginLeft: 8 }}>Copy landing link</button>
            <fetcher.Form method="post">
              <input type="hidden" name="intent" value="delete" />
              <input type="hidden" name="discountId" value={b.id} />
              <input type="hidden" name="productIds" value={JSON.stringify(b.productIds)} />
              <button type="submit" disabled={busy} style={{ background: "#fff", color: "#dc2626", border: "1px solid #fca5a5", borderRadius: 8, padding: "7px 14px", fontWeight: 600, cursor: "pointer" }} onClick={(e) => { if (!confirm("Delete this bundle?")) e.preventDefault(); }}>
                Delete
              </button>
            </fetcher.Form>
          </div>
        </div>
      ))}

      <div style={{ background: "#fff", border: "1px solid #e9e5ff", borderRadius: 14, padding: 18, marginTop: 24, boxShadow: "0 4px 16px rgba(124,58,237,0.08)" }}>
        <h1 style={{ margin: "0 0 16px", fontSize: 22, color: "#4c1d95" }}>{editDiscountId ? "Edit bundle" : "Create a bundle"}</h1>
      <fetcher.Form method="post">
        <input type="hidden" name="intent" value="create" />
        <input type="hidden" name="editDiscountId" value={editDiscountId} />
        <input type="hidden" name="oldProductIds" value={JSON.stringify(oldProductIds)} />
        <label>
          Bundle name
          <input name="title" required value={editTitle} onChange={(e) => setEditTitle(e.target.value)} style={{ display: "block", width: "100%", margin: "4px 0 16px" }} />
        </label>
        <label>
  Block title (optional) - what customers see
  <input name="blockTitle" value={blockTitle} onChange={(e) => setBlockTitle(e.target.value)} placeholder="Leave empty for automatic title" style={{ display: "block", width: "100%", margin: "4px 0 4px" }} />
  <span style={{ display: "block", margin: "0 0 16px 0", fontSize: 13, color: "#666" }}>Leave empty to keep automatic title.</span>
</label>
                <label>
          Block color
          <input name="blockColor" type="color" value={blockColor} onChange={(e) => setBlockColor(e.target.value)} style={{ display: "block", width: "80px", height: "40px", margin: "4px 0 16px", padding: 0, border: "none", background: "none", cursor: "pointer" }} />
        </label>
                <label>
          Block text (optional)
          <input name="blockText" value={blockText} onChange={(e) => setBlockText(e.target.value)} placeholder="e.g. Special offer, today only!" style={{ display: "block", width: "100%", padding: "8px", margin: "4px 0 4px" }} />
          <span style={{ display: "block", fontSize: "12px", color: "#6d7175", margin: "0 0 16px 0" }}>Leave empty to keep automatic text.</span>
        </label>
                <label>
          Button text (optional)
          <input name="buttonText" value={buttonText} onChange={(e) => setButtonText(e.target.value)} placeholder="e.g. I want this deal!" style={{ display: "block", width: "100%", padding: "8px", margin: "4px 0 4px" }} />
          <span style={{ display: "block", fontSize: "12px", color: "#6d7175", margin: "0 0 16px 0" }}>Leave empty to keep automatic button text.</span>
        </label>
        <label>
          Block background color
          <input name="blockBgColor" type="color" value={blockBgColor} onChange={(e) => setBlockBgColor(e.target.value)} style={{ display: "block", width: "80px", height: "40px", margin: "4px 0 16px", padding: 0, border: "none", background: "none", cursor: "pointer" }} />
        </label>
        <label style={{ display: "block", margin: "0 0 8px" }}>
       <input name="showBadge" type="checkbox" value="true" checked={showBadge} onChange={(e) => setShowBadge(e.target.checked)} /> Show discount badge (e.g. {bundleType === "buy_x_get_y" ? (giftDiscountType === "fixed_amount" ? "-$10" : giftDiscountType === "fixed_price" ? "$10" : "-10%") : "-10%"})
        </label>
        <label style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 600, margin: "0 0 8px" }}>
          <input type="checkbox" name="showProgress" value="true" checked={showProgress} onChange={(e) => setShowProgress(e.target.checked)} style={{ width: 18, height: 18 }} />
          Show progress bar
        </label>
         <label style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 600, margin: "0 0 16px" }}>
          <input type="checkbox" name="showCountdown" value="true" checked={showCountdown} onChange={(e) => setShowCountdown(e.target.checked)} style={{ width: 18, height: 18 }} />
          Show countdown
        </label>
            <label style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 600, margin: "0 0 16px" }}><input type="checkbox" name="allowDiscountCodes" value="true" checked={allowDiscountCodes} onChange={(e) => setAllowDiscountCodes(e.target.checked)} style={{ width: 18, height: 18 }} /> Allow discount codes with this bundle</label>
        {showCountdown && (
                    <label style={{ display: "block", fontWeight: 600, margin: "0 0 16px" }}>
            Offer end date
            <input type="datetime-local" name="offerEndDate" value={offerEndDate} onChange={(e) => setOfferEndDate(e.target.value)} style={{ display: "block", width: "100%", marginTop: 6, padding: 10, borderRadius: 8, border: "1px solid #c9cccf" }} />
          </label>
        )}
        {!showCountdown && <input type="hidden" name="offerEndDate" value={offerEndDate} />}
        <label>
          Block corners
          <select name="blockRadius" value={blockRadius} onChange={(e) => setBlockRadius(Number(e.target.value))} style={{ display: "block", width: "100%", padding: "8px", margin: "4px 0 16px" }}>
            <option value="0">Square</option>
            <option value="10">Rounded</option>
            <option value="20">Very rounded</option>
          </select>
        </label>
        <label>
          Bundle type
          <select name="bundleType" value={bundleType} onChange={(e) => setBundleType(e.target.value)} style={{ display: "block", width: "100%", margin: "4px 0 16px" }}>
            <option value="fixed">Fixed bundle - same products every time</option>
            <option value="mix_match">Mix &amp; Match - customer chooses</option>
            <option value="quantity">Quantity tiers - buy more of the same product, save more</option>
            <option value="buy_x_get_y">Buy X Get Y - buy some, get a gift</option>
            <option value="upsell">Upsell / Cross-sell - frequently bought together</option>
          </select>
        </label>
        {(bundleType === "fixed" || bundleType === "mix_match" || bundleType === "upsell") && (
  <label>
    Discount type
    <select name="discountType" value={discountType} onChange={(e) => setDiscountType(e.target.value)} style={{ display: "block", width: "100%", padding: 8, marginTop: 4 }}>
      <option value="percentage">Percentage (%) - example 10% off</option>
      <option value="fixed_amount">Fixed amount ($) - example 20 off</option>
      <option value="fixed_price">Fixed price ($) - example bundle at 99</option>
    </select>
    <div style={{ height: 12 }} />
  </label>
)}
        {bundleType === "quantity" ? (
  <input type="hidden" name="percentage" value={tiers[0]?.percentage || 10} />
) : (
  <label>
   {bundleType === "buy_x_get_y" ? giftDiscountType === "fixed_amount" ? "Gift discount amount ($)" : giftDiscountType === "fixed_price" ? "Gift price ($)" : "Gift discount (%)" : discountType === "fixed_amount" ? "Discount amount ($)" : discountType === "fixed_price" ? "Bundle fixed price ($)" : "Discount (%)"}
   <input name="percentage" type="number" min={(bundleType !== "buy_x_get_y" && discountType === "fixed_price") || (bundleType === "buy_x_get_y" && giftDiscountType === "fixed_price") ? 0 : (bundleType !== "buy_x_get_y" && discountType === "fixed_amount") || (bundleType === "buy_x_get_y" && giftDiscountType === "fixed_amount") ? 0.01 : 1} max={(bundleType !== "buy_x_get_y" && discountType !== "percentage") || (bundleType === "buy_x_get_y" && giftDiscountType !== "percentage") ? undefined : bundleType === "buy_x_get_y" ? 100 : 90} step={(bundleType !== "buy_x_get_y" && discountType !== "percentage") || (bundleType === "buy_x_get_y" && giftDiscountType !== "percentage") ? "0.01" : "1"} required value={editPercentage} onChange={(e) => setEditPercentage(e.target.value)} style={{ display: "block", width: "100%", margin: "4px 0 16px" }} />
  </label>
)}
        {bundleType === "mix_match" && (
          <label>
            Customer must choose
            <input name="minItems" type="number" min="2" max="30" required value={minItems} onChange={(e) => setMinItems(Number(e.target.value))} style={{ display: "block", width: "100%", margin: "4px 0 16px" }} />
            <span style={{ fontSize: 13, color: "#666" }}>Example: Choose 3 out of the list below</span>
          </label>
        )}
              {bundleType === "buy_x_get_y" && (
        <div style={{ margin: "0 0 16px" }}>
                    <label>
            Gift discount type
            <select name="giftDiscountType" value={giftDiscountType} onChange={(e) => setGiftDiscountType(e.target.value)} style={{ display: "block", width: "100%", margin: "4px 0 16px" }}>
              <option value="percentage">Percentage (%) - example 30</option>
              <option value="fixed_amount">Fixed amount ($) - example 20 off</option>
              <option value="fixed_price">Fixed price ($) - example gift at 5</option>
            </select>
          </label>
          <label style={{ display: "block", margin: "0 0 16px" }}>
            <input name="automaticGift" type="checkbox" value="true" checked={automaticGift} onChange={(e) => setAutomaticGift(e.target.checked)} /> Automatic gift - added for the customer, no choice
          </label>
          <label>
            Buy
            <input name="buyQuantity" type="number" min="1" max="30" required value={buyQuantity} onChange={(e) => setBuyQuantity(Number(e.target.value))} style={{ display: "block", width: "100%", margin: "4px 0 16px" }} />
          </label>
          <label>
            Get
            <input name="getQuantity" type="number" min="1" max="30" required value={getQuantity} onChange={(e) => setGetQuantity(Number(e.target.value))} style={{ display: "block", width: "100%", margin: "4px 0 16px" }} />
            <span style={{ fontSize: 13, color: "#666" }}>Example: Buy 2, get 1 gift</span>
          </label>
        </div>
      )}
        {bundleType === "quantity" && (
  <div style={{ margin: "0 0 16px" }}>
    <input type="hidden" name="tiers" value={JSON.stringify(tiers)} />
    <p style={{ margin: "0 0 8px", fontWeight: 600 }}>Quantity tiers</p>
    {tiers.map((tier, index) => (
      <div key={index} style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 8 }}>
        <span>Buy</span>
        <input type="number" min="2" value={tier.quantity} onChange={(e) => updateTier(index, "quantity", e.target.value)} style={{ width: 70 }} />
        <span>save</span>
        <input type="number" min={tier.discountType === "fixed_price" ? 0 : tier.discountType === "fixed_amount" ? 0.01 : 1} max={!tier.discountType || tier.discountType === "percentage" ? 90 : undefined} step={!tier.discountType || tier.discountType === "percentage" ? "1" : "0.01"} value={tier.percentage} onChange={(e) => updateTier(index, "percentage", e.target.value)} style={{ width: 70 }} />
        <select value={tier.discountType || "percentage"} onChange={(e) => updateTier(index, "discountType", e.target.value)}>
  <option value="percentage">% off</option>
  <option value="fixed_amount">$ off</option>
  <option value="fixed_price">fixed price $</option>
</select>
        {tiers.length > 1 && (
          <button type="button" onClick={() => removeTier(index)}>Remove</button>
        )}
      </div>
    ))}
    <button type="button" onClick={addTier}>+ Add tier</button>
  </div>
)}
        {bundleType === "fixed" && <input type="hidden" name="minItems" value={products.length} />}
        <button type="button" onClick={pickProducts} style={{ background: "#ede9fe", color: "#6d28d9", border: "1px solid #c4b5fd", borderRadius: 8, padding: "8px 14px", fontWeight: 600, cursor: "pointer" }}>
        {bundleType === "quantity" ? "Choose 1 product" : bundleType === "buy_x_get_y" ? "Choose products to buy (1 to 30)" : bundleType === "upsell" ? "Choose trigger product first, then offered products (2 to 30)" : "Choose products (2 to 30)"}
        </button>
        <ul>
          {products.map((p) => (
            <li key={p.id}>{p.title}</li>
          ))}
        </ul>
              {bundleType === "buy_x_get_y" && (
        <div style={{ margin: "16px 0" }}>
          <button type="button" onClick={pickGiftProducts} style={{ background: "#ede9fe", color: "#6d28d9", border: "1px solid #c4b5fd", borderRadius: 8, padding: "8px 14px", fontWeight: 600, cursor: "pointer" }}>
            Choose gift products (1 to 30)
          </button>
          <ul>
            {giftProducts.map((p) => (
              <li key={p.id}>{p.title}</li>
            ))}
          </ul>
          {products.length >= 1 && giftProducts.length >= 1 && (
           <p style={{ fontSize: 13, color: "#666" }}>Buy X Get Y: customer buys {buyQuantity}, then {automaticGift ? "gets" : "chooses"} {getQuantity} gift{Number(getQuantity) > 1 ? "s" : ""} {giftDiscountType === "fixed_amount" ? `at -$${editPercentage} off` : giftDiscountType === "fixed_price" ? `at $${editPercentage}` : `at -${editPercentage}% off`}{automaticGift ? " automatically" : ""}.</p>
          )}
          <input type="hidden" name="giftProducts" value={JSON.stringify(giftProducts)} />
        </div>
      )}
        {bundleType === "mix_match" && products.length >= 2 && (
          <p style={{ fontSize: 13, color: "#666" }}>Mix &amp; Match: customer will pick {minItems} different products out of {products.length} {discountType === "fixed_amount" ? `to save $${editPercentage}.` : discountType === "fixed_price" ? `for a fixed price of $${editPercentage}.` : `to get -${editPercentage}% off.`}</p>
        )}
        {editDiscountId && <p style={{ fontSize: 13, color: "#666" }}>You are editing an existing bundle. Your current products and discount have been loaded. You can change them before saving.</p>}
        <input type="hidden" name="products" value={JSON.stringify(products)} />
       {/* CHECKLIST */}
<div style={{ border: "1px solid #e9e5ff", borderRadius: 12, padding: 12, marginBottom: 12, background: "#f8f7ff" }}>
  <p style={{ margin: "0 0 8px", fontWeight: 700, color: "#1e1b4b" }}>Checklist</p>
  <p style={{ margin: "4px 0", fontSize: 14 }}>{editTitle ? "✅" : "⬜"} Bundle name</p>
    <p style={{ margin: "4px 0", fontSize: 14 }}>{(bundleType === "quantity" ? products.length === 1 : bundleType === "buy_x_get_y" ? products.length >= 1 : products.length >= 2) ? "✅" : "⬜"} {bundleType === "quantity" ? "Exactly 1 product" : bundleType === "buy_x_get_y" ? "At least 1 product to buy" : bundleType === "upsell" ? "Trigger product + at least 1 offered product" : "At least 2 products"} ({products.length})</p>
    {bundleType === "buy_x_get_y" && <p style={{ margin: "4px 0", fontSize: 14 }}>{giftProducts.length >= 1 ? "✅" : "⬜"} At least 1 gift product ({giftProducts.length})</p>}
   <p style={{ margin: "4px 0", fontSize: 14 }}>{(bundleType === "buy_x_get_y" ? giftDiscountType === "fixed_price" ? Number(editPercentage) >= 0 : giftDiscountType === "fixed_amount" ? Number(editPercentage) > 0 : Number(editPercentage) >= 1 && Number(editPercentage) <= 100 : bundleType === "quantity" ? tiers.length > 0 && tiers.every((t) => Number(t.quantity) >= 2 && (t.discountType === "fixed_price" ? Number(t.percentage) >= 0 : t.discountType === "fixed_amount" ? Number(t.percentage) > 0 : Number(t.percentage) >= 1 && Number(t.percentage) <= 90)) : discountType === "fixed_price" ? Number(editPercentage) >= 0 : discountType === "fixed_amount" ? Number(editPercentage) > 0 : Number(editPercentage) >= 1 && Number(editPercentage) <= 90) ? "✅" : "⬜"} {bundleType === "buy_x_get_y" ? giftDiscountType === "fixed_amount" ? "Gift discount amount is set" : giftDiscountType === "fixed_price" ? "Gift price is set" : "Gift discount between 1 and 100%" : bundleType === "quantity" ? "Quantity tiers are set" : discountType === "fixed_amount" ? "Discount amount is set" : discountType === "fixed_price" ? "Bundle fixed price is set" : "Discount between 1 and 90%"}</p>
    <p style={{ margin: "4px 0", fontSize: 14 }}>{bundleType ? "✅" : "⬜"} Bundle type: {bundleType === "mix_match" ? "Mix & Match" : bundleType === "quantity" ? "Quantity tiers" : bundleType === "buy_x_get_y" ? "Buy X Get Y" : bundleType === "upsell" ? "Upsell / Cross-sell" : "Fixed"}</p>
   <p style={{ margin: "4px 0", fontSize: 14 }}>{bundleType === "mix_match" ? (Number(minItems) >= 2 && Number(minItems) <= products.length ? "✅" : "⬜") : bundleType === "buy_x_get_y" ? (Number(buyQuantity) >= 1 && Number(buyQuantity) <= products.length && Number(getQuantity) >= 1 && Number(getQuantity) <= giftProducts.length ? "✅" : "⬜") : "✅"} {bundleType === "mix_match" ? "Mix & Match: how many to choose is set" : bundleType === "quantity" ? "Quantity tiers: " + tiers.length + " tier(s) set" : bundleType === "buy_x_get_y" ? "Buy X Get Y: buy " + buyQuantity + " of " + products.length + ", get " + getQuantity + " of " + giftProducts.length + " gift" + (Number(getQuantity) > 1 ? "s" : "") : bundleType === "upsell" ? "Upsell / Cross-sell: first product is trigger, others are offered" : "Fixed: no choice needed"}</p>
</div>
           <button type="submit" disabled={busy || !editTitle?.trim() || (bundleType === "quantity" ? products.length !== 1 : bundleType === "buy_x_get_y" ? (products.length < 1 || giftProducts.length < 1 || Number(buyQuantity) < 1 || Number(buyQuantity) > products.length || Number(getQuantity) < 1 || Number(getQuantity) > giftProducts.length || (giftDiscountType === "fixed_price" ? Number(editPercentage) < 0 : giftDiscountType === "fixed_amount" ? !(Number(editPercentage) > 0) : Number(editPercentage) < 1 || Number(editPercentage) > 100)) : bundleType === "mix_match" ? (products.length < 2 || Number(minItems) < 2 || Number(minItems) > products.length) : products.length < 2)} style={{ background: "linear-gradient(135deg,#7c3aed,#2563eb)", color: "#fff", border: "none", borderRadius: 8, padding: "10px 18px", fontWeight: 700, cursor: busy || !editTitle?.trim() || (bundleType === "quantity" ? products.length !== 1 : bundleType === "buy_x_get_y" ? (products.length < 1 || giftProducts.length < 1 || Number(buyQuantity) < 1 || Number(buyQuantity) > products.length || Number(getQuantity) < 1 || Number(getQuantity) > giftProducts.length || (giftDiscountType === "fixed_price" ? Number(editPercentage) < 0 : giftDiscountType === "fixed_amount" ? !(Number(editPercentage) > 0) : Number(editPercentage) < 1 || Number(editPercentage) > 100)) : bundleType === "mix_match" ? (products.length < 2 || Number(minItems) < 2 || Number(minItems) > products.length) : products.length < 2) ? "not-allowed" : "pointer", opacity: busy || !editTitle?.trim() || (bundleType === "quantity" ? products.length !== 1 : bundleType === "buy_x_get_y" ? (products.length < 1 || giftProducts.length < 1 || Number(buyQuantity) < 1 || Number(buyQuantity) > products.length || Number(getQuantity) < 1 || Number(getQuantity) > giftProducts.length || (giftDiscountType === "fixed_price" ? Number(editPercentage) < 0 : giftDiscountType === "fixed_amount" ? !(Number(editPercentage) > 0) : Number(editPercentage) < 1 || Number(editPercentage) > 100)) : bundleType === "mix_match" ? (products.length < 2 || Number(minItems) < 2 || Number(minItems) > products.length) : products.length < 2) ? 0.5 : 1, marginTop: 8 }}>
          {busy ? "Saving..." : editDiscountId ? "Save changes" : "Create bundle"}
        </button>
        {editDiscountId && <button type="button" onClick={cancelEdit} style={{ marginLeft: 8, background: "#fff", color: "#4c1d95", border: "1px solid #ddd6fe", borderRadius: 8, padding: "10px 14px", fontWeight: 600, cursor: "pointer" }}>Cancel edit</button>}
      </fetcher.Form>
      {fetcher.data?.error && <p style={{ color: "#b42318" }}>{fetcher.data.error}</p>}
      {fetcher.data?.success && <p style={{ color: "#1a7f37" }}>{fetcher.data?.message || "Done! Your bundle is created. Check it on your product page."}</p>}
      </div>
    </div>
  );
}
