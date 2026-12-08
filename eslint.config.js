// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require("eslint/config");
const expoConfig = require("eslint-config-expo/flat");

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ["dist/*", ".expo/*", ".claude/*", "ios/*", "android/*", "services/promos/node_modules/*", "services/promos/.local/*"],
  },
  {
    // TypeScript already checks namespace members; the import plugin can't see expo-notifications' re-exported enums.
    files: ["**/*.ts", "**/*.tsx"],
    rules: { "import/namespace": "off" },
  },
  {
    // jest.mock() is hoisted above the imports, so a test that needs the mocked module loads it with
    // require() inside the test (or after jest.resetModules()), and imports can follow a mock on purpose.
    files: ["**/__tests__/**", "**/*.test.ts", "**/*.test.tsx", "jest/**"],
    rules: { "@typescript-eslint/no-require-imports": "off", "import/first": "off" },
  },
  {
    // jest.setup.js runs as a plain script; the test files import from @jest/globals or get the types.
    files: ["jest.setup.js"],
    languageOptions: { globals: { jest: "readonly" } },
  },
]);
