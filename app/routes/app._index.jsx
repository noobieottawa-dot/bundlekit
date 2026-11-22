import { useAppBridge } from "@【entity-shopify¦canonical_name=Shopify】/app-bridge-react";
import { boundary } from "@【entity-shopify¦canonical_name=Shopify】/【entity-shopify¦canonical_name=Shopify】-app-react-router/server";
import { authenticate } from "../【entity-shopify¦canonical_name=Shopify】.server";

export const loader = async ({ request }) => {
  await authenticate.admin(request);
  return null;
};

export default function Index() {
  const 【entity-shopify¦canonical_name=Shopify】 = useAppBridge();

  const goToBundles = () => {
    shopify.navigation.navigate("/app/bundles");
  };

  return (
    <s-page heading="Bundlekit">
      <s-section heading="Bienvenue sur Bundlekit">
        <s-paragraph>
          Crée des packs &quot;Souvent achetés ensemble&quot; en quelques minutes.
          Choisis 2 à 4 produits, définis une remise en %, et ton pack
          s&apos;affiche automatiquement sur tes pages produits.
        </s-paragraph>
        <s-stack direction="inline" gap="base">
          <s-button onClick={goToBundles}>
            Voir mes packs
          </s-button>
        </s-stack>
      </s-section>

      <s-section heading="Comment ça marche ?">
        <s-unordered-list>
          <s-list-item>
            Va dans Packs et crée un pack avec 2 à 4 produits
          </s-list-item>
          <s-list-item>
            Choisis ton pourcentage de remise
          </s-list-item>
          <s-list-item>
            Le pack s&apos;affiche sur ta boutique et la remise s&apos;applique dans le panier
          </s-list-item>
        </s-unordered-list>
      </s-section>

      <s-section slot="aside" heading="Bundlekit">
        <s-paragraph>
          <s-text>Application : </s-text>
          <s-text>Packs produits avec remise automatique</s-text>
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