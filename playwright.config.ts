import { defineConfig } from "@playwright/test";
const baseURL = "http://127.0.0.1:4173";
export default defineConfig({
  testDir: "tests",
  webServer: {
    command: "serve out -l tcp://127.0.0.1:4173 --no-clipboard",
    url: baseURL,
  },
  use: {
    baseURL,
    launchOptions: { executablePath: process.env.CHROMIUM_PATH },
  },
  projects: [320, 390, 768, 1440].map((width) => ({
    name: String(width),
    use: { viewport: { width, height: 850 } },
  })),
});
