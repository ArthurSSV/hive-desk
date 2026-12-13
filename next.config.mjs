/** @type {import('next').NextConfig} */
// standalone: на сервере запускается облегчённая сборка (.next/standalone/server.js) — меньше памяти на Render
const nextConfig = { reactStrictMode: true, output: "standalone" };
export default nextConfig;
