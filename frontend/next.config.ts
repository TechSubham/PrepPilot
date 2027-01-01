import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  devIndicators: false,
  allowedDevOrigins: ["127.0.0.1"],
  // Leave room for multipart headers around a 15 MiB study PDF.
  experimental: { proxyTimeout: 300_000, proxyClientMaxBodySize: "16mb" },
  async rewrites() {
    const base = (
      process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8000"
    ).replace(/\/+$/, "");
    return ["resume", "jd"]
      .map((name) => ({
        source: `/api/${name}/:path*`,
        destination: `${base}/api/${name}/:path*`,
      }))
      .concat([{ source: "/api/:path*", destination: `${base}/:path*` }]);
  },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
