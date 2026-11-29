import { useNavigate } from "@remix-run/react";
import { authenticate } from "../shopify.server";

export const loader = async ({ request }) => {
  await authenticate.admin(request);
  return null;
};

export default function Index() {
  const navigate = useNavigate();
  return (
    <div style={{ padding: "20px", maxWidth: "700px" }}>
      <h1>Welcome to Bundlekit</h1>
      <p>Create "Frequently bought together" bundles to increase your average order value.</p>
      <button onClick={() => navigate("/app/bundles/new")} style={{ padding: "12px 20px", background: "#111", color: "#fff", border: "0", borderRadius: "6px", cursor: "pointer", marginRight: "10px" }}>
        Create a bundle
      </button>
      <button onClick={() => navigate("/app/bundles")} style={{ padding: "12px 20px", cursor: "pointer" }}>
        View bundles
      </button>
      <h2 style={{ marginTop: "30px" }}>How it works</h2>
      <ol>
        <li>Create a bundle with 2 to 4 products</li>
        <li>Choose your discount. You decide: 10%, 20%, 30% or more</li>
        <li>Your bundle shows automatically on your product page</li>
        <li>Your customer adds the whole bundle to cart in one click</li>
      </ol>
      <p><b>Tip:</b> Start with your best-selling product and add 2 complementary products. It takes less than 2 minutes.</p>
    </div>
  );
}