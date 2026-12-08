// The space above a tab's title: iOS insets a scrolling screen below the status bar on its own,
// so the scaffold only adds its 8pt; padding by the inset as well doubled the gap above "Tu semana".

import { act } from "react";
import { Platform, StyleSheet, Text } from "react-native";
import { createRoot } from "test-renderer";
import { Screen } from "@/components/ui/Screen";

jest.mock("react-native-worklets", () => ({}));
jest.mock("react-native-reanimated", () => require("../../../../jest/reanimated-mock"));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 62, bottom: 34, left: 0, right: 0 }) }));
jest.mock("expo-router", () => ({ useSegments: () => ["(tabs)", "semana"] }));
jest.mock("@/components/ui/Toaster", () => ({ Toaster: () => null }));

async function paddingTop(props: Partial<React.ComponentProps<typeof Screen>> = {}) {
  const root = createRoot();
  await act(async () => root.render(<Screen {...props}><Text>Tu semana</Text></Screen>));
  const [scroll] = root.container.queryAll((n) => n.type === "RCTScrollView");
  const top = StyleSheet.flatten(scroll.props.contentContainerStyle).paddingTop;
  await act(async () => root.unmount());
  return top;
}

const os = Platform.OS;
afterEach(() => {
  Platform.OS = os;
});

it("on iOS the scroll view's own inset is the only status bar space", async () => {
  Platform.OS = "ios";
  expect(await paddingTop()).toBe(8);
  // A screen that turns the system inset off pads by it itself.
  expect(await paddingTop({ scrollProps: { contentInsetAdjustmentBehavior: "never" } })).toBe(62 + 8);
});

it("on Android (no system inset) the scaffold pads by the status bar", async () => {
  Platform.OS = "android";
  expect(await paddingTop()).toBe(62 + 8);
});
