import "@shopify/ui-extensions/preact";
import {render} from 'preact';

export default async () => {
  render(<Extension />, document.body);
};

function Extension() {
  const {i18n} = shopify;
  
  return (
    <s-page heading="Bundlekit packs">
      <s-scroll-box>
        <s-box padding="small">
        <s-text>Scan the bundle products. The Bundlekit discount applies automatically.</s-text> 
        </s-box>
      </s-scroll-box>
    </s-page>
  );
}