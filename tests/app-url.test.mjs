import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

const jiti = createJiti(import.meta.url, {
  alias: {
    "@": rootDir,
  },
});

const appUrl = await jiti.import("../lib/app-url.ts");

describe("getAppBaseUrl and buildAppUrl", () => {
  const originalAppUrl = process.env.NEXT_PUBLIC_APP_URL;
  const originalVercelProd = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  const originalVercelUrl = process.env.VERCEL_URL;
  const originalWindow = globalThis.window;

  afterEach(() => {
    if (originalAppUrl === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
    else process.env.NEXT_PUBLIC_APP_URL = originalAppUrl;

    if (originalVercelProd === undefined)
      delete process.env.VERCEL_PROJECT_PRODUCTION_URL;
    else process.env.VERCEL_PROJECT_PRODUCTION_URL = originalVercelProd;

    if (originalVercelUrl === undefined) delete process.env.VERCEL_URL;
    else process.env.VERCEL_URL = originalVercelUrl;

    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
  });

  it("uses NEXT_PUBLIC_APP_URL and normalizes trailing slashes and paths", () => {
    process.env.NEXT_PUBLIC_APP_URL = "https://safeam.example.com/subpath/";
    globalThis.window = { location: { origin: "https://old-clone.vercel.app" } };

    assert.equal(appUrl.getAppBaseUrl(), "https://safeam.example.com");
    assert.equal(
      appUrl.buildAppUrl("/pay/order-123"),
      "https://safeam.example.com/pay/order-123"
    );
    assert.equal(
      appUrl.buildAppUrl("/pay/order-123#key=abc"),
      "https://safeam.example.com/pay/order-123#key=abc"
    );
    assert.equal(
      appUrl.buildAppUrl("/seller/order-123?key=xyz"),
      "https://safeam.example.com/seller/order-123?key=xyz"
    );
  });

  it("falls back to window.location.origin in browser when NEXT_PUBLIC_APP_URL is unset or invalid", () => {
    process.env.NEXT_PUBLIC_APP_URL = "not-a-valid-url";
    globalThis.window = { location: { origin: "https://preview.example.com" } };

    assert.equal(appUrl.getAppBaseUrl(), "https://preview.example.com");
    assert.equal(
      appUrl.buildAppUrl("pay/order-456"),
      "https://preview.example.com/pay/order-456"
    );
  });

  it("falls back to Vercel env vars and localhost on server", () => {
    delete process.env.NEXT_PUBLIC_APP_URL;
    delete globalThis.window;
    process.env.VERCEL_PROJECT_PRODUCTION_URL = "prod-safeam.vercel.app";

    assert.equal(appUrl.getAppBaseUrl(), "https://prod-safeam.vercel.app");

    delete process.env.VERCEL_PROJECT_PRODUCTION_URL;
    delete process.env.VERCEL_URL;
    assert.equal(appUrl.getAppBaseUrl(), "http://localhost:3000");
  });
});
