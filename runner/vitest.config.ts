import { defineConfig } from "vitest/config";

// The default 5s per-test ceiling is not enough for the replay tests, which read
// every committed transcript and hash the archived reports. On a cold CI runner
// they have crossed it and gone red, which reads as a broken checkout to anyone
// running `make test-runner`. The ceiling is raised rather than the work cut,
// so a genuinely stuck test still fails, just later.
export default defineConfig({
  test: {
    testTimeout: 30000,
    hookTimeout: 30000,
  },
});
