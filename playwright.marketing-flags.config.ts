import { marketingConfig } from "./playwright.marketing.config";

// The landing page with every flagged claim on (MARKETING_LIVE_INTAKE, MARKETING_ICO_REGISTERED,
// MARKETING_PI_INSURANCE), on its own port: runs tests/marketing/*.flags.spec.ts. Part of npm run test:marketing.
export default marketingConfig({ flags: true, port: 3104 });
