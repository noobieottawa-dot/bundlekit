import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";

export const loader = async ({ request }) => {
  await authenticate.admin(request);
  return null;
};

export default function Index() {
  const bridge = useAppBridge();

  const goToBundles = () => {
    bridge.navigation.navigate("/app/bundles");
  };

  return (
    <s-page heading="Bundlekit">
      <s-section heading="Welcome to Bundlekit">
        <s-paragraph>
          Create bundles &quot;Frequently bought together&quot; in a few minutes.
          Choose 2 to 4 products, set a discount %, and your bundle
          shows automatically on your product pages.
        </s-paragraph>
        <s-stack direction="inline" gap="base">
          <s-button onClick={goToBundles}>
            View my bundles
          </s-button>
        </s-stack>
      </s-section>

      <s-section heading="How does it work ?">
        <s-unordered-list>
          <s-list-item>
            Go to packs and create a bundle with 2 to 4 products
          </s-list-item>
          <s-list-item>
            Choose your discount percentage
          </s-list-item>
          <s-list-item>
            The bundle shows on your store and the discount applies in the cart
          </s-list-item>
        </s-unordered-list>
      </s-section>

      <s-section slot="aside" heading="Bundlekit">
        <s-paragraph>
          <s-text>App : </s-text>
          <s-text>Product bundles with automatic discount</s-text>
        </s-paragraph>
        <s-paragraph>
          <s-text>Support : </s-text>
          <s-link href="mailto:bundlekit@gmail.com">
            bundlekit@gmail.com
          </s-link>
        </s-paragraph>
      </s-section>
    </s-page>
  );
}

export const headers = (headersArgs) => {
  return boundary.headers(headersArgs);
};