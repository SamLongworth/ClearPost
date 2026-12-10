import { marketingConfig } from "./playwright.marketing.config";

// The landing page as a staging deployment (CLEARPOST_ENV=staging, made-up settings): runs
// tests/marketing/*.staging.spec.ts. Part of npm run test:marketing.
export default marketingConfig({ staging: true, port: 3107 });
