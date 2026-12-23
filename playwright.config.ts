import { defineConfig } from "@playwright/test";
const baseURL = "http://127.0.0.1:4173";
const browsers: ("chromium" | "webkit")[] = ["chromium", "webkit"];
export default defineConfig({
  testDir: "tests",
  timeout: 60000,
  webServer: {
    command:
      "serve out -l tcp://127.0.0.1:4173 --no-clipboard --no-request-logging",
    url: baseURL,
  },
  use: { baseURL, actionTimeout: 6000 },
  projects: browsers.flatMap((browserName) =>
    [320, 360, 390, 430, 768, 1024, 1440].map((width) => ({
      name: browserName + "-" + width,
      use: {
        browserName,
        viewport: { width, height: 850 },
        launchOptions: {
          executablePath:
            browserName === "chromium" ? process.env.CHROMIUM_PATH : undefined,
        },
      },
    })),
  ),
});
