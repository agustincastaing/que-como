// The tab bar ticks when a finger changes tab: not when the tabs mount, not on a tap on the tab
// already open, and not for a tab the native side refused.

import { act } from "react";
import { createRoot } from "test-renderer";
import * as Haptics from "expo-haptics";

jest.mock("expo-haptics", () => ({ selectionAsync: jest.fn(() => Promise.resolve()), impactAsync: jest.fn(() => Promise.resolve()), notificationAsync: jest.fn(() => Promise.resolve()), ImpactFeedbackStyle: {}, NotificationFeedbackType: {} }));
jest.mock("react-native-worklets", () => ({}));
jest.mock("react-native-reanimated", () => require("../../../../jest/reanimated-mock"));
// The native tab bar can't render here: keep what the layout hands it.
const mockTabsProps: { current: Record<string, unknown> | null } = { current: null };
jest.mock("expo-router/native-tabs", () => {
  const Dummy = ({ children }: { children?: unknown }) => children ?? null;
  const NativeTabs = (props: Record<string, unknown>) => {
    mockTabsProps.current = props;
    return props.children;
  };
  const Trigger = Object.assign(Dummy, { Label: () => null, Icon: () => null });
  return { NativeTabs: Object.assign(NativeTabs, { Trigger }) };
});

const TabsLayout = require("@/app/(tabs)/_layout").default;
const { tabHapticListeners } = require("@/app/(tabs)/_layout");

beforeEach(() => jest.clearAllMocks());

it("does not tick as the tabs mount", async () => {
  const root = createRoot();
  await act(async () => root.render(<TabsLayout />));
  expect(mockTabsProps.current?.screenListeners).toBe(tabHapticListeners);
  expect(Haptics.selectionAsync).not.toHaveBeenCalled();
  await act(async () => root.unmount());
});

it("ticks once for a tab change, never for the open tab or a refused one", () => {
  const press = (focused: boolean, isPrevented = false) => tabHapticListeners({ navigation: { isFocused: () => focused } }).tabPress({ data: { isPrevented } });
  press(true);
  press(false, true);
  expect(Haptics.selectionAsync).not.toHaveBeenCalled();
  press(false);
  expect(Haptics.selectionAsync).toHaveBeenCalledTimes(1);
});
