import { Page, Layout, Card, Button, Text, BlockStack, List, Banner } from "@【entity-shopify¦canonical_name=Shopify】/polaris";
import { useNavigate } from "@remix-run/react";
import { authenticate } from "../【entity-shopify¦canonical_name=Shopify】.server";

export const loader = async ({ request }) => {
  await authenticate.admin(request);
  return null;
};

export default function Index() {
  const navigate = useNavigate();

  return (
    <Page title="Welcome to Bundlekit">
      <Layout>
        <Layout.Section>
          <Card>
            <BlockStack gap="400">
              <Text as="h2" variant="headingMd">
                Create "Frequently bought together" bundles
              </Text>
              <Text as="p" variant="bodyMd">
                Help your customers discover products that go well together and increase your average order value.
              </Text>
              <Button variant="primary" onClick={() => navigate("/app/bundles/new")}>
                Create a bundle
              </Button>
              <Button onClick={() => navigate("/app/bundles")}>
                View bundles
              </Button>
            </BlockStack>
          </Card>
        </Layout.Section>

        <Layout.Section>
          <Card title="How it works">
            <List type="number">
              <List.Item>Create a bundle with 2 to 4 products</List.Item>
              <List.Item>Choose your discount. You decide: 10%, 20%, 30% or more</List.Item>
              <List.Item>Your bundle shows automatically on your product page</List.Item>
              <List.Item>Your customer adds the whole bundle to cart in one click</List.Item>
            </List>
          </Card>
        </Layout.Section>

        <Layout.Section>
          <Banner title="Tip" tone="info">
            <p>
              Start with your best-selling product and add 2 complementary products. It takes less than 2 minutes.
            </p>
          </Banner>
        </Layout.Section>
      </Layout>
    </Page>
  );
}