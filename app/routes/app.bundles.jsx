import { useState } from "react";
import { json } from "@remix-run/node";
import { useLoaderData, useSubmit, useNavigation, Form } from "@remix-run/react";
import {
  Page,
  Layout,
  Card,
  Text,
  TextField,
  Button,
  BlockStack,
  InlineStack,
  Select,
  ResourceList,
  ResourceItem,
  Thumbnail,
  Badge,
  Banner,
} from "@【entity-shopify¦canonical_name=Shopify】/polaris";
import { authenticate } from "../【entity-shopify¦canonical_name=Shopify】.server";

export async function loader({ request }) {
  const { admin } = await authenticate.admin(request);
  const res = await admin.graphql(`
    query {
      discountNodes(first: 50) {
        edges {
          node {
            id
            discount {
              __typename
              ... on DiscountAutomaticApp {
                title
                startsAt
              }
            }
            metafield(namespace: "bundlekit", key: "config") {
              value
            }
          }
        }
      }
    }
  `);
  const data = await res.json();
  const bundles = [];
  for (const edge of data.data.discountNodes.edges) {
    const cfgRaw = edge.node.metafield?.value;
    if (!cfgRaw) continue;
    try {
      const cfg = JSON.parse(cfgRaw);
      bundles.push({
        id: edge.node.id,
        title: edge.node.discount?.title || cfg.name || "Bundle",
        config: cfg,
      });
    } catch {}
  }
  const prodRes = await admin.graphql(`
    query {
      products(first: 50) {
        edges {
          node {
            id
            title
            handle
            status
            featuredImage { url altText }
            variants(first: 1) { edges { node { price } } }
          }
        }
      }
    }
  `);
  const prodData = await prodRes.json();
  const products = prodData.data.products.edges.map((e) => ({
    id: e.node.id,
    title: e.node.title,
    handle: e.node.handle,
    status: e.node.status,
    image: e.node.featuredImage?.url || "",
    price: e.node.variants.edges[0]?.node.price || "0",
  }));
  return json({ bundles, products });
}

export async function action({ request }) {
  const { admin } = await authenticate.admin(request);
  const form = await request.formData();
  const intent = form.get("intent");
  if (intent === "delete") {
    const id = form.get("id");
    await admin.graphql(
      `mutation($id: ID!) { discountAutomaticDelete(id: $id) { deletedAutomaticDiscountId userErrors { message } } }`,
      { variables: { id } }
    );
    return json({ ok: true });
  }
  const name = form.get("name");
  const percentage = Number(form.get("percentage"));
  const handles = JSON.parse(form.get("handles") || "[]");
  const bundleType = form.get("bundleType") || "fixed";
  const minItems = Number(form.get("minItems") || handles.length);
  const editId = form.get("editId");
  const config = {
    name,
    percentage,
    handles,
    bundleType,
    minItems: bundleType === "mix_match" ? minItems : handles.length,
  };
  const metafield = {
    namespace: "bundlekit",
    key: "config",
    type: "json",
    value: JSON.stringify(config),
  };
  if (editId) {
    await admin.graphql(
      `mutation($id: ID!, $metafields: [MetafieldsSetInput!]!) {
        metafieldsSet(metafields: $metafields) { userErrors { message } }
      }`,
      {
        variables: {
          id: editId,
          metafields: [{ ...metafield, ownerId: editId }],
        },
      }
    );
    const upd = await admin.graphql(
      `mutation($id: ID!, $automaticAppDiscount: DiscountAutomaticAppInput!) {
        discountAutomaticAppUpdate(id: $id, automaticAppDiscount: $automaticAppDiscount) {
          userErrors { message }
        }
      }`,
      {
        variables: {
          id: editId,
          automaticAppDiscount: {
            title: name,
            functionId: process.env.【entity-SHOPIFY_BUNDLE_FUNCTION_ID¦canonical_name=Shopify】,
            startsAt: new Date().toISOString(),
          },
        },
      }
    );
    const updJson = await upd.json();
    if (updJson.data?.discountAutomaticAppUpdate?.userErrors?.length) {
      return json({ error: updJson.data.discountAutomaticAppUpdate.userErrors[0].message }, { status: 400 });
    }
    return json({ ok: true });
  }
  const res = await admin.graphql(
    `mutation($automaticAppDiscount: DiscountAutomaticAppInput!) {
      discountAutomaticAppCreate(automaticAppDiscount: $automaticAppDiscount) {
        automaticAppDiscount { discountId }
        userErrors { message }
      }
    }`,
    {
      variables: {
        automaticAppDiscount: {
          title: name,
          functionId: process.env.【entity-SHOPIFY_BUNDLE_FUNCTION_ID¦canonical_name=Shopify】,
          startsAt: new Date().toISOString(),
          metafields: [metafield],
        },
      }
    }
  );
  const data = await res.json();
  if (data.data?.discountAutomaticAppCreate?.userErrors?.length) {
    return json({ error: data.data.discountAutomaticAppCreate.userErrors[0].message }, { status: 400 });
  }
  return json({ ok: true });
}

export default function Bundles() {
  const { bundles, products } = useLoaderData();
  const submit = useSubmit();
  const nav = useNavigation();
  const [name, setName] = useState("");
  const [percentage, setPercentage] = useState("20");
  const [bundleType, setBundleType] = useState("fixed");
  const [minItems, setMinItems] = useState("3");
  const [selected, setSelected] = useState([]);
  const [editId, setEditId] = useState("");
  const [error, setError] = useState("");

  const toggleProduct = (handle) => {
    setSelected((prev) => prev.includes(handle) ? prev.filter((h) => h !== handle) : [...prev, handle]);
  };

  const startEdit = (b) => {
    setName(b.config.name);
    setPercentage(String(b.config.percentage));
    setBundleType(b.config.bundleType || "fixed");
    setMinItems(String(b.config.minItems || b.config.handles.length));
    setSelected(b.config.handles);
    setEditId(b.id);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const resetForm = () => {
    setName("");
    setPercentage("20");
    setBundleType("fixed");
    setMinItems("3");
    setSelected([]);
    setEditId("");
    setError("");
  };

  const handleSave = () => {
    if (!name.trim()) { setError("Please enter a bundle name."); return; }
    const pct = Number(percentage);
    if (!pct || pct <= 0 || pct > 90) { setError("Please enter a percentage between 1 and 90."); return; }
    if (selected.length < 2) { setError("Please select at least 2 products."); return; }
    if (bundleType === "mix_match") {
      const m = Number(minItems);
      if (!m || m < 2 || m > selected.length) {
        setError(`For Mix & Match, choose a number between 2 and ${selected.length}.`);
        return;
      }
    }
    const fd = new FormData();
    fd.append("name", name);
    fd.append("percentage", percentage);
    fd.append("handles", JSON.stringify(selected));
    fd.append("bundleType", bundleType);
    fd.append("minItems", minItems);
    if (editId) fd.append("editId", editId);
    submit(fd, { method: "post" });
    resetForm();
  };

  return (
    <Page title="My bundles">
      <Layout>
        <Layout.Section>
          <Card>
            <BlockStack gap="400">
              <Text as="h2" variant="headingMd">{editId ? "Edit bundle" : "Create a bundle"}</Text>
              {error && <Banner tone="critical">{error}</Banner>}
              <TextField label="Bundle name" value={name} onChange={setName} placeholder="e.g. Winter Pack" autoComplete="off" />
              <InlineStack gap="400">
                <Select
                  label="Bundle type"
                  options={[
                    { label: "Fixed bundle - same products every time", value: "fixed" },
                    { label: "Mix & Match - customer chooses", value: "mix_match" },
                  ]}
                  value={bundleType}
                  onChange={setBundleType}
                />
                <TextField label="Discount %" type="number" value={percentage} onChange={setPercentage} autoComplete="off" />
                {bundleType === "mix_match" && (
                  <TextField label="Customer must choose" type="number" value={minItems} onChange={setMinItems} autoComplete="off" helpText="e.g. Choose 3 out of the list below" />
                )}
              </InlineStack>
              {bundleType === "mix_match" && (
                <Banner tone="info">
                  Mix &amp; Match: choose {selected.length} products below, the customer will pick {minItems} of them on the product page to get -{percentage}% off.
                </Banner>
              )}
              <Text as="p" variant="bodyMd">
                {bundleType === "fixed" ? "Select the products in this fixed bundle:" : "Select the pool of products the customer can choose from:"}
              </Text>
              <ResourceList
                resourceName={{ singular: "product", plural: "products" }}
                items={products.filter((p) => p.status === "ACTIVE")}
                renderItem={(item) => {
                  const isSelected = selected.includes(item.handle);
                  return (
                    <ResourceItem id={item.id} onClick={() => toggleProduct(item.handle)}>
                      <InlineStack gap="300" align="space-between" blockAlign="center">
                        <InlineStack gap="300" blockAlign="center">
                          <Thumbnail source={item.image} alt={item.title} size="small" />
                          <Text as="span">{item.title}</Text>
                        </InlineStack>
                        <InlineStack gap="200" blockAlign="center">
                          <Text as="span">${item.price}</Text>
                          <Button size="slim" variant={isSelected ? "primary" : "secondary"} onClick={() => toggleProduct(item.handle)}>
                            {isSelected ? "Selected" : "Select"}
                          </Button>
                        </InlineStack>
                      </InlineStack>
                    </ResourceItem>
                  );
                }}
              />
              <InlineStack gap="300">
                <Button variant="primary" onClick={handleSave} loading={nav.state === "submitting"}>
                  {editId ? "Save changes" : "Create bundle"}
                </Button>
                {editId && <Button onClick={resetForm}>Cancel edit</Button>}
              </InlineStack>
            </BlockStack>
          </Card>
        </Layout.Section>
        <Layout.Section>
          <Card>
            <BlockStack gap="300">
              <Text as="h2" variant="headingMd">Your bundles</Text>
              {bundles.length === 0 && <Text as="p">No bundles yet. Create your first bundle above.</Text>}
              {bundles.map((b) => (
                <InlineStack key={b.id} gap="300" align="space-between" blockAlign="center">
                  <BlockStack gap="100">
                    <Text as="p" fontWeight="bold">{b.config.name} - {b.config.percentage}% off</Text>
                    <Text as="p" tone="subdued">
                      {b.config.bundleType === "mix_match" ? `Mix & Match - Choose ${b.config.minItems} out of ${b.config.handles.length}` : `Fixed - ${b.config.handles.length} products`}
                    </Text>
                  </BlockStack>
                  <InlineStack gap="200">
                    <Badge tone={b.config.bundleType === "mix_match" ? "success" : "info"}>
                      {b.config.bundleType === "mix_match" ? "Mix & Match" : "Fixed"}
                    </Badge>
                    <Button size="slim" onClick={() => startEdit(b)}>Edit</Button>
                    <Button size="slim" tone="critical" onClick={() => {
                      const fd = new FormData();
                      fd.append("intent", "delete");
                      fd.append("id", b.id);
                      submit(fd, { method: "post" });
                    }}>Delete</Button>
                  </InlineStack>
                </InlineStack>
              ))}
            </BlockStack>
          </Card>
        </Layout.Section>
      </Layout>
    </Page>
  );
}