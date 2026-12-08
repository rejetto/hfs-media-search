import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
    testDir: './tests/e2e',
    fullyParallel: true,
    forbidOnly: !!process.env.CI,
    retries: process.env.CI ? 2 : 0,
    reporter: 'list',
    use: { trace: 'retain-on-failure', screenshot: 'only-on-failure', timezoneId: 'Europe/Rome' },
    projects: [
        { name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1920, height: 1080 } } },
        { name: 'Android', use: devices['Pixel 7'] },
        { name: 'iPhone 6', use: devices['iPhone 6'] },
        { name: 'firefox', use: {
            ...devices['Desktop Firefox'],
            // keep localhost navigation independent of Firefox bounce-tracking heuristics
            launchOptions: { firefoxUserPrefs: { 'privacy.bounceTrackingProtection.mode': 0 } },
        } },
    ],
})
