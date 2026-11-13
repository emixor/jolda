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
  // Плавающая кнопка dev-индикатора Next.js на мобильном наезжала на микрофон
  // чата Жол. В проде её нет; убираем и в dev — демо показывают на dev-сервере.
  devIndicators: false,
};

export default nextConfig;
