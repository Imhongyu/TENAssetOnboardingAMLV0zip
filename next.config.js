/** @type {import('next').NextConfig} */
const nextConfig = {
  allowedDevOrigins: [
    '127.0.0.1',
    'localhost',
    '*.replit.dev',
    '*.repl.co',
    '*.sisko.replit.dev',
    '*.replit.app',
  ],
  // Prevent Next.js / Turbopack from bundling Node-native packages.
  // pdf-parse and @napi-rs/canvas use native bindings that must be resolved
  // by the host Node runtime, not inlined into the webpack/Turbopack bundle.
  serverExternalPackages: [
    'pdf-parse',
    '@napi-rs/canvas',
  ],
};

module.exports = nextConfig;
