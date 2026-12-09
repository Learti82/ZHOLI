import { execSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import type { NextConfig } from "next";

/**
 * Build id, baked into the JS and published as /version.json. An open page compares the
 * two to notice a new deployment. That matters because the host's browser runs the rules,
 * so a host tab left open from before an update would keep playing by the old rules.
 */
function buildId(): string {
  if (process.env.VERCEL_GIT_COMMIT_SHA) return process.env.VERCEL_GIT_COMMIT_SHA.slice(0, 12);
  try {
    return execSync("git rev-parse --short=12 HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {
    return "dev";
  }
}
const BUILD_ID = process.env.NODE_ENV === "development" ? "dev" : buildId();
writeFileSync("public/version.json", JSON.stringify({ id: BUILD_ID }));

/**
 * Static export: the whole game is plain HTML/JS/CSS (no server, no database).
 * Players talk to each other through free public MQTT relays; the host's browser runs the game.
 */
const nextConfig: NextConfig = {
  output: "export",
  env: { ZHOLI_BUILD: BUILD_ID },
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
