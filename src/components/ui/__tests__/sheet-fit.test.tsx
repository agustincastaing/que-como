// The short sheet closes with a drag on its card. While it presents another modal from inside (the store's
// web view, a React child of the card), touches in that modal bubble to the card: a scroll in the page would
// pull the sheet shut under it. `noDrag` takes the card's responder handlers away for that time.

import { act } from "react";
import { Text } from "react-native";
import { createRoot } from "test-renderer";
import { Sheet } from "@/components/ui/Sheet";
import { dropReview } from "@/lib/store-review";

jest.mock("react-native-worklets", () => ({}));
jest.mock("react-native-reanimated", () => require("../../../../jest/reanimated-mock"));
jest.mock("react-native-safe-area-context", () => require("react-native-safe-area-context/jest/mock").default);
jest.mock("@/components/ui/icons", () => new Proxy({}, { get: (_, k) => (k === "__esModule" ? true : () => null) }));
jest.mock("@/lib/store-review", () => ({ dropReview: jest.fn() }));
jest.mock("@/components/ui/Toaster", () => ({ Toaster: () => null }));

async function draggable(props: Partial<React.ComponentProps<typeof Sheet>>) {
  const root = createRoot();
  await act(async () =>
    root.render(
      <Sheet fit open onClose={() => {}} title="Llevá tu lista a Coto" {...props}>
        <Text>Tocá «Cargar 18 productos»</Text>
      </Sheet>,
    ),
  );
  const n = root.container.queryAll((node) => typeof node.props.onMoveShouldSetResponderCapture === "function").length;
  await act(async () => root.unmount());
  return n > 0;
}

it("the short sheet takes drags, except while it presents another modal", async () => {
  expect(await draggable({})).toBe(true);
  expect(await draggable({ noDrag: true })).toBe(false);
});

it.each([true, false])("any sheet that opens (short: %s) drops the App Store review that was about to be asked", async (fit) => {
  const drop = jest.mocked(dropReview).mockClear();
  const root = createRoot();
  const show = (open: boolean) => act(async () => root.render(<Sheet fit={fit} open={open} onClose={() => {}} title="Mañana hay promo">{null}</Sheet>));
  await show(false);
  expect(drop).not.toHaveBeenCalled();
  await show(true);
  expect(drop).toHaveBeenCalledTimes(1);
  await act(async () => root.unmount());
});
