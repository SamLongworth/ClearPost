import { marketingConfig } from "./playwright.marketing.config";

// Captures the landing page's feature images (npm run capture:marketing): the app's own components with the sample
// organisation's fixture data (lib/marketing/fixtures.ts), drawn with the app's own styles, written to
// public/marketing/features. Not part of npm run test:marketing; rerun it when the app's screens change.
export default marketingConfig({ capture: true, port: 3108 });
