import "@shopify/ui-extensions/preact";
import {render} from 'preact';
import {useState, useEffect} from 'preact/hooks';

export default async () => {
  render(<Extension />, document.body);
};

function Extension() {
  const [bundles, setBundles] = useState([]);
  const [status, setStatus] = useState('Loading packs...');
  const [busy, setBusy] = useState('');

  useEffect(() => { load(); }, []);

  async function load() {
    try {
      const token = await shopify.session.getSessionToken();
      const res = await fetch('https://bundlekit.onrender.com/api/pos-bundles', {
        headers: {Authorization: `Bearer ${token}`},
      });
      const data = await res.json();
      setBundles(data.bundles || []);
      setStatus((data.bundles || []).length ? '' : 'No bundle found.');
    } catch (e) {
      setStatus('Could not load packs. ' + e.message);
    }
  }

  async function addPack(bundle) {
    setBusy(bundle.id);
    setStatus('');
    try {
      const products = bundle.bundleType === 'mix_match'
        ? bundle.products.slice(0, bundle.minItems || bundle.products.length)
        : bundle.products;
      for (const p of products) {
        if (p.variantId) await shopify.cart.addLineItem(p.variantId, 1);
      }
      setStatus(bundle.title + ' added to cart.');
    } catch (e) {
      setStatus('Add failed. ' + e.message);
    }
    setBusy('');
  }

  async function addOne(product) {
    setBusy(product.variantId);
    try {
      await shopify.cart.addLineItem(product.variantId, 1);
      setStatus(product.title + ' added.');
    } catch (e) {
      setStatus('Add failed. ' + e.message);
    }
    setBusy('');
  }

  return (
    <s-page heading="Bundlekit packs">
      <s-scroll-box>
        <s-box padding="small">
          <s-text>Tap a pack to add it. Discount applies automatically.</s-text>
          {status ? <s-text>{status}</s-text> : null}
          {bundles.map((bundle) => (
            <s-box key={bundle.id} padding="small">
              <s-text>{bundle.title}</s-text>
              <s-text>{bundle.bundleType}{bundle.bundleType === 'mix_match' ? ` - choose ${bundle.minItems}` : ''}</s-text>
              {bundle.products.map((p) => (
                <s-button key={p.id} disabled={busy === p.variantId} onClick={() => addOne(p)}>
                  Add {p.title}
                </s-button>
              ))}
              <s-button variant="primary" disabled={busy === bundle.id} onClick={() => addPack(bundle)}>
                {busy === bundle.id ? 'Adding...' : 'Add pack'}
              </s-button>
            </s-box>
          ))}
        </s-box>
      </s-scroll-box>
    </s-page>
  );
}