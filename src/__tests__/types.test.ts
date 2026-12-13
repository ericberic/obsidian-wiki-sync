import { DEFAULT_SETTINGS } from "../types";

describe("DEFAULT_SETTINGS", () => {
  test("enables auto sync every minute by default", () => {
    expect(DEFAULT_SETTINGS.autoSyncIntervalMinutes).toBe(1);
  });
});
