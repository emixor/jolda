import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  // Типы проверяются сборкой честно: никаких ignoreBuildErrors.
  // (Единственная известная проблема — examples/, он исключён в tsconfig
  // и не является частью продукта.)
  typescript: {
    ignoreBuildErrors: false,
  },
  reactStrictMode: false,
  allowedDevOrigins: ["*.space-z.ai"],
};

export default nextConfig;
