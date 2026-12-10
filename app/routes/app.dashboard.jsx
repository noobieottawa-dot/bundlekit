import { Page, Card, Text } from "@shopify/polaris";

export default function Dashboard() {
  return (
    <Page title="Dashboard">
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "16px" }}>
        <Card>
          <Text variant="headingMd" as="h2">Revenue from bundles</Text>
          <div style={{ marginTop: "8px" }}>
            <Text variant="headingLg" as="p">$2,450.00</Text>
          </div>
          <div style={{ marginTop: "4px" }}>
            <Text variant="bodyMd" as="p">This month</Text>
          </div>
        </Card>

        <Card>
          <Text variant="headingMd" as="h2">Best selling bundle</Text>
          <div style={{ marginTop: "8px" }}>
            <Text variant="headingLg" as="p">Roste</Text>
          </div>
          <div style={{ marginTop: "4px" }}>
            <Text variant="bodyMd" as="p">35 sales this month</Text>
          </div>
        </Card>

        <Card>
          <Text variant="headingMd" as="h2">Bundle conversion</Text>
          <div style={{ marginTop: "8px" }}>
            <Text variant="headingLg" as="p">20%</Text>
          </div>
          <div style={{ marginTop: "4px" }}>
            <Text variant="bodyMd" as="p">100 viewed, 20 bought</Text>
          </div>
        </Card>

        <Card>
          <Text variant="headingMd" as="h2">Often bought together</Text>
          <div style={{ marginTop: "8px" }}>
            <Text variant="headingLg" as="p">Oxygen + Liquid</Text>
          </div>
          <div style={{ marginTop: "4px" }}>
            <Text variant="bodyMd" as="p">Most frequent pair</Text>
          </div>
        </Card>
      </div>
    </Page>
  );
}
