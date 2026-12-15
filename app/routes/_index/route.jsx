import { redirect, Form, useActionData, useLoaderData } from "react-router";
import { login } from "../../shopify.server";
import { loginErrorMessage } from "./error.server";

export const loader = async ({ request }) => {
  const url = new URL(request.url);

  if (url.searchParams.get("shop")) {
    throw redirect(`/app?${url.searchParams.toString()}`);
  }

  return { showForm: Boolean(login) };
};

export const action = async ({ request }) => {
  const errors = loginErrorMessage(await login(request));

  return { errors };
};

const card = {
  marginTop: 16,
  background: "#fff",
  border: "1px solid #E9E5FF",
  borderRadius: 16,
  padding: 20,
  boxShadow: "0 4px 16px rgba(124,58,237,0.08)",
};

const buttonBase = {
  textDecoration: "none",
  padding: "11px 22px",
  borderRadius: 10,
  fontWeight: 700,
  fontSize: 14,
};

const primaryButton = {
  ...buttonBase,
  background: "linear-gradient(90deg, #7C3AED, #2563EB)",
  color: "#fff",
};

const secondaryButton = {
  ...buttonBase,
  background: "#fff",
  color: "#4F46E5",
  border: "1px solid #C7D2FE",
};

const links = [
  { href: "/app", label: "Home", primary: true },
  { href: "/app/bundles", label: "Bundles" },
  { href: "/app/dashboard", label: "Dashboard" },
  { href: "/app/ai", label: "Suggestions" },
];

export default function App() {
  const { showForm } = useLoaderData();
  const actionData = useActionData();
  const errors = actionData?.errors;

  return (
    <div style={{ background: "#F3F0FF", minHeight: "100vh", padding: 20, fontFamily: "sans-serif" }}>
      <div style={{ maxWidth: 900, margin: "0 auto" }}>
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

        <div style={card}>
          <h2 style={{ margin: "0 0 8px 0", color: "#1E1B4B", fontSize: 20 }}>Go back to Bundlekit</h2>
          <p style={{ margin: "0 0 16px 0", color: "#555", fontSize: 14, lineHeight: 1.6 }}>
            You are on the outside page of Bundlekit. Choose where you want to go. You do not need to go to Products to come back.
          </p>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            {links.map((l) => (
              <a key={l.href} href={l.href} style={l.primary ? primaryButton : secondaryButton}>
                {l.label}
              </a>
            ))}
          </div>
        </div>

        {showForm && (
          <div style={card}>
            <h2 style={{ margin: "0 0 8px 0", color: "#1E1B4B", fontSize: 20 }}>Log in to your store</h2>
            <p style={{ margin: "0 0 16px 0", color: "#555", fontSize: 14 }}>
              Enter your shop domain to open Bundlekit in your store.
            </p>
            <Form method="post" style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
              <label style={{ display: "flex", flexDirection: "column", gap: 6, flex: "1", minWidth: 220, fontSize: 14, fontWeight: 600, color: "#1E1B4B" }}>
                <span>Shop domain</span>
                <input
                  type="text"
                  name="shop"
                  style={{ padding: "11px 12px", borderRadius: 10, border: "1px solid #DDD6FE", fontSize: 14 }}
                />
                <span style={{ fontWeight: 400, color: "#666", fontSize: 13 }}>
                  {errors?.shop ?? "e.g: my-shop-domain.myshopify.com"}
                </span>
              </label>
              <button type="submit" style={{ ...primaryButton, border: "none", cursor: "pointer" }}>
                Log in
              </button>
            </Form>
          </div>
        )}

        <div style={card}>
          <p style={{ margin: 0, color: "#555", fontSize: 14 }}>
            Support :{" "}
            <a href="mailto: kingsleyneddy@gmail.com" style={{ color: "#4F46E5", fontWeight: 600 }}>
              kingsleyneddy@gmail.com
            </a>
          </p>
        </div>
      </div>
    </div>
  );
}
