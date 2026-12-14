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

  const goToDashboard = () => {
    bridge.navigation.navigate("/app/dashboard");
  };

  const goToSuggestions = () => {
    bridge.navigation.navigate("/app/ai");
  };

  return (
    <div style={{ background: "#F3F0FF", minHeight: "100vh", padding: 20, fontFamily: "sans-serif" }}>
      <div style={{ maxWidth: 900, margin: "0 auto" }}>
        {/* HEADER - same style as Bundles / Dashboard / Suggestions */}
        <div
          style={{
            background: "linear-gradient(90deg, #7C3AED 0%, #4F46E5 55%, #2563EB 100%)",
            borderRadius: 16,
            padding: "24px 28px",
            color: "#fff",
            boxShadow: "0 10px 30px rgba(124,58,237,0.25)",
          }}
        >
          <h1 style={{ margin: 0, fontSize: 28, fontWeight: 800 }}>Welcome to Bundlekit</h1>
          <p style={{ margin: "8px 0 0 0", fontSize: 14, opacity: 0.95, lineHeight: 1.5 }}>
            Create bundles &quot;Frequently bought together&quot; in a few minutes. Choose your products, set a discount %, and your bundle shows automatically on your product pages.
          </p>
        </div>

        {/* 3 REAL BUTTONS - no numbers, no Dashboard stats here */}
        <div style={{ display: "flex", gap: 16, marginTop: 16, flexWrap: "wrap" }}>
          {/* BUNDLES */}
          <div
            style={{
              flex: "1",
              minWidth: 220,
              background: "#fff",
              border: "1px solid #E9E5FF",
              borderRadius: 16,
              padding: 20,
              boxShadow: "0 4px 16px rgba(124,58,237,0.08)",
            }}
          >
            <h2 style={{ margin: "0 0 8px 0", color: "#1E1B4B", fontSize: 18 }}>View my bundles</h2>
            <p style={{ margin: "0 0 16px 0", color: "#555", fontSize: 14, lineHeight: 1.6 }}>
              Manage and edit your existing product bundles. Fixed bundles and Mix &amp; Match.
            </p>
            <button
              onClick={goToBundles}
              style={{
                background: "linear-gradient(90deg, #7C3AED, #2563EB)",
                color: "#fff",
                border: "none",
                padding: "11px 22px",
                borderRadius: 10,
                cursor: "pointer",
                fontWeight: 700,
                fontSize: 14,
                width: "100%",
              }}
            >
              View my bundles
            </button>
          </div>

          {/* DASHBOARD */}
          <div
            style={{
              flex: "1",
              minWidth: 220,
              background: "#fff",
              border: "1px solid #E9E5FF",
              borderRadius: 16,
              padding: 20,
              boxShadow: "0 4px 16px rgba(124,58,237,0.08)",
            }}
          >
            <h2 style={{ margin: "0 0 8px 0", color: "#1E1B4B", fontSize: 18 }}>View dashboard</h2>
            <p style={{ margin: "0 0 16px 0", color: "#555", fontSize: 14, lineHeight: 1.6 }}>
              Check bundle performance and activity overview. Your numbers live on the Dashboard page.
            </p>
            <button
              onClick={goToDashboard}
              style={{
                background: "#fff",
                color: "#4F46E5",
                border: "1px solid #C7D2FE",
                padding: "11px 22px",
                borderRadius: 10,
                cursor: "pointer",
                fontWeight: 700,
                fontSize: 14,
                width: "100%",
              }}
            >
              View dashboard
            </button>
          </div>

          {/* SUGGESTIONS */}
          <div
            style={{
              flex: "1",
              minWidth: 220,
              background: "#fff",
              border: "1px solid #E9E5FF",
              borderRadius: 16,
              padding: 20,
              boxShadow: "0 4px 16px rgba(124,58,237,0.08)",
            }}
          >
            <h2 style={{ margin: "0 0 8px 0", color: "#1E1B4B", fontSize: 18 }}>View suggestions</h2>
            <p style={{ margin: "0 0 16px 0", color: "#555", fontSize: 14, lineHeight: 1.6 }}>
              Discover products often bought together as suggestions, based on your orders.
            </p>
            <button
              onClick={goToSuggestions}
              style={{
                background: "#fff",
                color: "#4F46E5",
                border: "1px solid #C7D2FE",
                padding: "11px 22px",
                borderRadius: 10,
                cursor: "pointer",
                fontWeight: 700,
                fontSize: 14,
                width: "100%",
              }}
            >
              View suggestions
            </button>
          </div>
        </div>

        {/* HOW DOES IT WORK */}
        <div
          style={{
            marginTop: 16,
            background: "#fff",
            border: "1px solid #E9E5FF",
            borderRadius: 16,
            padding: 20,
            boxShadow: "0 4px 16px rgba(124,58,237,0.08)",
          }}
        >
          <h2 style={{ margin: "0 0 16px 0", color: "#1E1B4B", fontSize: 20 }}>How does it work ?</h2>
          <div style={{ display: "flex", gap: 20, flexWrap: "wrap" }}>
            <div style={{ flex: "1", minWidth: 180 }}>
              <span
                style={{
                  display: "inline-block",
                  background: "#7C3AED",
                  color: "#fff",
                  width: 28,
                  height: 28,
                  lineHeight: "28px",
                  textAlign: "center",
                  borderRadius: 999,
                  fontWeight: 800,
                  fontSize: 14,
                }}
              >
                1
              </span>
              <h3 style={{ margin: "10px 0 6px 0", color: "#1E1B4B", fontSize: 16 }}>Create a bundle</h3>
              <p style={{ margin: 0, color: "#555", fontSize: 14, lineHeight: 1.6 }}>
                Go to Bundles and create a bundle with your products.
              </p>
            </div>
            <div style={{ flex: "1", minWidth: 180 }}>
              <span
                style={{
                  display: "inline-block",
                  background: "#4F46E5",
                  color: "#fff",
                  width: 28,
                  height: 28,
                  lineHeight: "28px",
                  textAlign: "center",
                  borderRadius: 999,
                  fontWeight: 800,
                  fontSize: 14,
                }}
              >
                2
              </span>
              <h3 style={{ margin: "10px 0 6px 0", color: "#1E1B4B", fontSize: 16 }}>Set rules</h3>
              <p style={{ margin: 0, color: "#555", fontSize: 14, lineHeight: 1.6 }}>
                Choose your discount percentage and your bundle type.
              </p>
            </div>
            <div style={{ flex: "1", minWidth: 180 }}>
              <span
                style={{
                  display: "inline-block",
                  background: "#2563EB",
                  color: "#fff",
                  width: 28,
                  height: 28,
                  lineHeight: "28px",
                  textAlign: "center",
                  borderRadius: 999,
                  fontWeight: 800,
                  fontSize: 14,
                }}
              >
                3
              </span>
              <h3 style={{ margin: "10px 0 6px 0", color: "#1E1B4B", fontSize: 16 }}>Activate</h3>
              <p style={{ margin: 0, color: "#555", fontSize: 14, lineHeight: 1.6 }}>
                The bundle shows on your store and the discount applies in the cart.
              </p>
            </div>
          </div>
        </div>

        {/* SUPPORT */}
        <div
          style={{
            marginTop: 16,
            background: "#fff",
            border: "1px solid #E9E5FF",
            borderRadius: 16,
            padding: 20,
          }}
        >
          <h2 style={{ margin: "0 0 8px 0", color: "#1E1B4B", fontSize: 18 }}>Bundlekit</h2>
          <p style={{ margin: "0 0 6px 0", color: "#555", fontSize: 14 }}>
            App : Product bundles with automatic discount
          </p>
          <p style={{ margin: 0, color: "#555", fontSize: 14 }}>
            Support :{" "}
            <a href="mailto:bundlekit@gmail.com" style={{ color: "#4F46E5", fontWeight: 600 }}>
              bundlekit@gmail.com
            </a>
          </p>
        </div>
      </div>
    </div>
  );
}

export const headers = (headersArgs) => {
  return boundary.headers(headersArgs);
};
