// The reminders card in Semana: after the first day, on top once the cart or a recipe was seen
// (moved only off screen), answered once, and counted as shown once.

import AsyncStorage from "@react-native-async-storage/async-storage";
import { act } from "react";
import { createRoot, type Root } from "test-renderer";
import { track } from "@/lib/analytics";
import { noteSeenWeek, resetReminderOffer } from "@/lib/reminder-offer";
import { disableReminders } from "@/lib/notifications";
import { useRemindersCard } from "@/features/reminders/RemindersOffer";

const mockFocus = { on: true };
const mockToasts: string[] = [];
const mockRequest = jest.fn(async () => ({ granted: true, canAskAgain: true }));
jest.mock("react-native-worklets", () => ({}));
jest.mock("react-native-reanimated", () => require("../../../../jest/reanimated-mock"));
jest.mock("@/components/ui/icons", () => new Proxy({}, { get: (_, k) => (k === "__esModule" ? true : () => null) }));
jest.mock("expo-router", () => ({ router: { push: jest.fn(), navigate: jest.fn() }, useIsFocused: () => mockFocus.on }));
jest.mock("expo-notifications", () => ({
  getPermissionsAsync: jest.fn(async () => ({ granted: false, canAskAgain: true })),
  requestPermissionsAsync: () => mockRequest(),
  cancelAllScheduledNotificationsAsync: jest.fn(async () => {}),
  IosAuthorizationStatus: { PROVISIONAL: 3, EPHEMERAL: 4 },
}));
jest.mock("@/lib/analytics", () => ({ ...jest.requireActual("@/lib/analytics"), track: jest.fn(), setUserProps: jest.fn() }));
jest.mock("@/lib/ui-store", () => ({ ...jest.requireActual("@/lib/ui-store"), showToast: (m: string) => void mockToasts.push(m) }));

let latest: ReturnType<typeof useRemindersCard>;
const see = (v: typeof latest) => {
  latest = v;
};
function Probe({ onView }: { onView: typeof see }) {
  const v = useRemindersCard(true);
  onView(v);
  return v.card;
}
const flush = () =>
  act(async () => {
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
  });
const roots: Root[] = [];
async function mount(root = createRoot()) {
  if (!roots.includes(root)) roots.push(root);
  await act(async () => root.render(<Probe onView={see} />));
  await flush();
  return root;
}
const shown = () => jest.mocked(track).mock.calls.filter(([name]) => name === "Reminders Offer Shown").map(([, p]) => p);
const answers = () => (latest.card as React.ReactElement<{ onAccept: () => Promise<void>; onDismiss: () => void }>).props;

beforeEach(async () => {
  await act(async () => disableReminders({ keepAsked: false }));
  await AsyncStorage.clear();
  resetReminderOffer();
  mockFocus.on = true;
  mockToasts.length = 0;
  mockRequest.mockClear();
  jest.mocked(track).mockClear();
});
afterEach(async () => {
  for (const r of roots.splice(0)) await act(async () => r.unmount());
});

it("sits in the list until the cart or a recipe was seen, and moves only off screen", async () => {
  const root = await mount();
  expect(latest.card).not.toBeNull();
  expect(latest.top).toBe(false);
  // Seen while Semana is still in focus: nothing jumps.
  await act(async () => noteSeenWeek());
  expect(latest.top).toBe(false);
  mockFocus.on = false;
  await mount(root);
  mockFocus.on = true;
  await mount(root);
  expect(latest.top).toBe(true);
  await mount(root);
  expect(shown()).toEqual([{ surface: "semana_list" }, { surface: "semana_top" }]);
});

it("mounts on top when the cart was already seen", async () => {
  noteSeenWeek();
  await mount();
  expect(latest.top).toBe(true);
});

it("isn't counted while Semana is out of focus, and only once a session", async () => {
  mockFocus.on = false;
  const root = await mount();
  expect(shown()).toEqual([]);
  mockFocus.on = true;
  await mount(root);
  await mount();
  expect(shown()).toEqual([{ surface: "semana_list" }]);
});

it("«Ahora no» doesn't come back", async () => {
  await mount();
  await act(async () => answers().onDismiss());
  expect(latest.card).toBeNull();
  await mount();
  expect(latest.card).toBeNull();
  expect(mockToasts).toEqual([]);
});

it("«Activar avisos» asks the OS once; the toast comes after the card closed", async () => {
  await mount();
  const { onAccept } = answers();
  await act(async () => {
    await onAccept();
  });
  expect(mockRequest).toHaveBeenCalledTimes(1);
  expect(latest.card).toBeNull();
  expect(mockToasts).toEqual([]);
  await act(async () => {
    await new Promise((r) => setTimeout(r, 420));
  });
  expect(mockToasts).toEqual(["Listo. Te avisamos como mucho una vez por día."]);
});
