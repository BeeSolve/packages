import { dashboardViteConfig } from "@beesolve/dashboard-kit/vite";

import packageJson from "./package.json" with { type: "json" };

export default dashboardViteConfig({
  adapterOut: "dist/build",
  appVersion: packageJson.version,
  csp: {
    "frame-src": ["self"],
  },
});
