/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  serverExternalPackages: ['exceljs-hardened'],
  outputFileTracingIncludes: {
    '/*': ['./node_modules/@node-rs/argon2-linux-*/**/*'],
  },
};
export default nextConfig;
