import { Page, Layout, Card, Text } from "@shopify/polaris";

export default function Dashboard() {
  return (
    <Page title="Dashboard">
      <Layout>
        <Layout.Section>
          <Card>
            <Text variant="headingMd" as="h2">Revenue from bundles</Text>
            <Text variant="headingXl" as="p">$2,450.00</Text>
            <Text variant="bodyMd" as="p">This month</Text>
          </Card>
        </Layout.Section>

        <Layout.Section>
          <Card>
            <Text variant="headingMd" as="h2">Best selling bundle</Text>
            <Text variant="headingXl" as="p">Roste</Text>
            <Text variant="bodyMd" as="p">35 sales this month</Text>
          </Card>
        </Layout.Section>

        <Layout.Section>
          <Card>
            <Text variant="headingMd" as="h2">Bundle conversion</Text>
            <Text variant="headingXl" as="p">20%</Text>
            <Text variant="bodyMd" as="p">100 viewed, 20 bought</Text>
          </Card>
        </Layout.Section>

        <Layout.Section>
          <Card>
            <Text variant="headingMd" as="h2">Often bought together</Text>
            <Text variant="headingXl" as="p">Oxygen + Liquid</Text>
            <Text variant="bodyMd" as="p">Most frequent pair</Text>
          </Card>
        </Layout.Section>
      </Layout>
    </Page>
  );
}
