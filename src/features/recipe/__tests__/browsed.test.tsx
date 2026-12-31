// A recipe opened from Recetas says where it came from, and doesn't count as having seen the week (the reminders offer waits for that).

import { act } from "react";
import { createRoot } from "test-renderer";
import { hydrateAppState } from "@/lib/app-state";
import { RecipeScreen } from "../RecipeScreen";

const mockParams: { current: Record<string, string> } = { current: {} };
const mockTrack = jest.fn();
const mockSeen = jest.fn();
jest.mock("@/lib/analytics", () => ({ ...jest.requireActual("@/lib/analytics"), track: (...a: unknown[]) => mockTrack(...a) }));
jest.mock("@/lib/reminder-offer", () => ({ noteSeenWeek: () => mockSeen() }));
jest.mock("react-native-worklets", () => ({ scheduleOnRN: (f: (...a: unknown[]) => void, ...a: unknown[]) => f(...a) }));
jest.mock("react-native-reanimated", () => {
  const mock = require("../../../../jest/reanimated-mock");
  class Keyframe {
    duration = () => this;
    delay = () => this;
    reduceMotion = () => this;
  }
  return new Proxy(mock, { get: (t, k) => (k === "Keyframe" ? Keyframe : k === "useAnimatedReaction" ? () => {} : t[k]) });
});
jest.mock("react-native-safe-area-context", () => require("react-native-safe-area-context/jest/mock").default);
jest.mock("@/components/ui/icons", () => new Proxy({}, { get: (_, k) => (k === "__esModule" ? true : () => null) }));
jest.mock("expo-router", () => {
  const passthrough = ({ children }: { children: unknown }) => children;
  return {
    router: {},
    useLocalSearchParams: () => mockParams.current,
    useIsFocused: () => true,
    useIsPreview: () => false,
    usePreventZoomTransitionDismissal: () => {},
    Link: Object.assign(passthrough, { AppleZoomTarget: passthrough, AppleZoom: passthrough }),
  };
});
jest.mock("expo-keep-awake", () => ({ activateKeepAwakeAsync: jest.fn(async () => {}), deactivateKeepAwake: jest.fn(async () => {}) }));
jest.mock("expo-notifications", () => ({}));
jest.mock("react-native-webview", () => ({ WebView: () => null }));

async function open(params: Record<string, string>) {
  mockParams.current = { id: "locro", ...params };
  mockTrack.mockClear();
  mockSeen.mockClear();
  const root = createRoot();
  await act(async () => root.render(<RecipeScreen />));
  await act(async () => root.unmount());
  return mockTrack.mock.calls;
}

beforeAll(() => hydrateAppState());

it("from the tab or its search: the source goes, the week wasn't seen", async () => {
  for (const source of ["library", "search"]) {
    expect(await open({ desde: source })).toEqual([["Recipe Viewed", { recipe_id: "locro", from_plan: false, source }]]);
    expect(mockSeen).not.toHaveBeenCalled();
  }
});

it("from anywhere else, as always; a made-up source isn't sent", async () => {
  for (const params of [{}, { desde: "cualquiera" }] as Record<string, string>[]) {
    expect(await open(params)).toEqual([["Recipe Viewed", { recipe_id: "locro", from_plan: false }]]);
    expect(mockSeen).toHaveBeenCalledTimes(1);
  }
});
