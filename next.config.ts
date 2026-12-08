import type { NextConfig } from "next";

/**
 * Static export: the whole game is plain HTML/JS/CSS (no server, no database).
 * Players talk to each other through free public MQTT relays; the host's browser runs the game.
 */
const nextConfig: NextConfig = {
  output: "export",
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
