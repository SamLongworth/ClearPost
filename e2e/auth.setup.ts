import { test as setup } from "@playwright/test";
import { VIEWER, VIEWER_STATE, signIn } from "./support/auth";

// Viewers enrol in two-step verification too (Week 3 decision 9): enrol once, then reuse the session.
setup("sign the viewer in with two-step verification", async ({ page }) => {
  await signIn(page, VIEWER);
  await page.context().storageState({ path: VIEWER_STATE });
});
