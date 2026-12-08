import { BACKUP_PREFIX, STORAGE_KEYS, STORAGE_PREFIX } from "@/lib/storage";

describe("storage keys", () => {
  it("all live under the prefix that wipeAll removes, and none repeats", () => {
    const keys = Object.values(STORAGE_KEYS);
    expect(keys.every((k) => k.startsWith(STORAGE_PREFIX))).toBe(true);
    expect(BACKUP_PREFIX.startsWith(STORAGE_PREFIX)).toBe(true);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
