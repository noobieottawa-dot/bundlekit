import "@shopify/ui-extensions/preact";
import {render} from 'preact';

export default async () => {
  render(<Extension />, document.body);
}

function Extension() {
  const {i18n} = shopify;
  
  return (
    <s-tile
      heading="Bundlekit"
      subheading="Add a bundle"
      onClick={() => shopify.action.presentModal()}
    />
  );
}