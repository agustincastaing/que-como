/* global __dirname */
/**
 * Unit tests for the pure logic (planner, matching, cart) and small UI pieces (`app`, jest-expo),
 * and for the promos pipeline (`promos`, services/promos/test) in plain Node: it never runs in
 * React Native, and jest-expo's lazy globals break its suites on CI.
 */
const moduleNameMapper = { "^@/(.*)$": "<rootDir>/src/$1" };

// The app's code runs through the React Compiler when app.json turns it on, as in every build (Metro
// asks babel-preset-expo for it; jest's caller doesn't): a hook the compiler memoizes differently
// (it drops a useMemo dependency the callback doesn't read) must fail here, not on a phone. Test files
// and their jest.mock factories stay as written.
const path = require("path");
const { resolveBabelOptions } = require("jest-expo/src/resolveBabelOptions");
const babelJest = require.resolve("babel-jest", { paths: [path.dirname(require.resolve("jest-expo/package.json"))] });
const babelOptions = resolveBabelOptions(__dirname);
const reactCompiler = require("./app.json").expo.experiments?.reactCompiler === true;
const srcDir = path.join(__dirname, "src").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const appTransform = {
  [`^${srcDir}/(?!.*/__tests__/).*\\.[jt]sx?$`]: [babelJest, { ...babelOptions, caller: { ...babelOptions.caller, supportsReactCompiler: reactCompiler } }],
  "\\.[jt]sx?$": [babelJest, babelOptions],
};
// El pipeline tiene su propio node_modules (npm): que jest no lo indexe.
const modulePathIgnorePatterns = ["<rootDir>/services/promos/node_modules/", "<rootDir>/services/promos/.local/"];

module.exports = {
  projects: [
    {
      displayName: "app",
      preset: "jest-expo",
      moduleNameMapper,
      setupFiles: ["./jest.setup.js"],
      transform: appTransform,
      testPathIgnorePatterns: ["/node_modules/", "/.expo/", "<rootDir>/services/"],
      modulePathIgnorePatterns,
    },
    {
      displayName: "promos",
      testEnvironment: "node",
      roots: ["<rootDir>/services/promos/test"],
      transform: { "^.+\\.[jt]sx?$": ["babel-jest", { presets: ["babel-preset-expo"] }] },
      moduleNameMapper,
      modulePathIgnorePatterns,
    },
  ],
};
