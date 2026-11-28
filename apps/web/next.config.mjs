const apiUrl = process.env.API_INTERNAL_URL ?? 'http://localhost:4000';

/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ['@sbi/schemas'],
  eslint: { ignoreDuringBuilds: true }, // linting runs from the repo root (pnpm lint)
  async rewrites() {
    // Same-origin proxy so the session cookie is first-party for the PWA and browsers.
    return [{ source: '/api/:path*', destination: `${apiUrl}/api/:path*` }];
  },
};

export default nextConfig;
