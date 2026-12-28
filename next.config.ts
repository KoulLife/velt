import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // next dev가 AGENTS.md에 내용을 자동으로 추가하지 않게 합니다.
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default nextConfig;
