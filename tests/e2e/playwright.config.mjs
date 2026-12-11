// Dev-only smoke tests in real browser engines (Chromium, WebKit = Safari), desktop and phone.
// Run: tools/run_e2e.sh  (keeps npm cache and browsers inside tests/e2e/)
import { defineConfig, devices } from "@playwright/test";

const PORT = 8797;

export default defineConfig({
  testDir: ".",
  testMatch: "*.spec.mjs",
  timeout: 30_000,
  fullyParallel: true,
  reporter: [["list"]],
  use: { baseURL: `http://127.0.0.1:${PORT}/`, trace: "off" },
  webServer: {
    command: `python3 -m http.server ${PORT} --bind 127.0.0.1 --directory ../../frontend`,
    url: `http://127.0.0.1:${PORT}/index.html`,
    reuseExistingServer: false,
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
    { name: "iphone", use: { ...devices["iPhone 15"] } },
    { name: "ipad", use: { ...devices["iPad (gen 7)"] } },
    { name: "android", use: { ...devices["Pixel 7"] } },
  ],
});
