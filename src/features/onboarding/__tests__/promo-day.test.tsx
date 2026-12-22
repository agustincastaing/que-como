// The payment step's counter and the store step count "esta semana" from the day the flow gives them
// (StepProps.today / now), not each from its own `new Date()`: the React Compiler caches that per mount,
// so the two could disagree after midnight. The phone's clock here is a week before that day.

import { act } from "react";
import { createRoot } from "test-renderer";
import type { PromoFeed, Promo } from "@/lib/promos/types";
import { newDraft } from "@/features/onboarding/draft";

jest.mock("react-native-worklets", () => ({}));
jest.mock("react-native-reanimated", () => require("../../../../jest/reanimated-mock"));
jest.mock("react-native-safe-area-context", () => require("react-native-safe-area-context/jest/mock").default);
jest.mock("@/components/ui/icons", () => new Proxy({}, { get: (_, k) => (k === "__esModule" ? true : () => null) }));
jest.mock("expo-router", () => ({ router: { push: jest.fn() } }));
jest.mock("expo-image", () => {
  const { View } = require("react-native");
  return { Image: (props: object) => <View {...props} /> };
});

const mockPromo: Promo = {
  id: "carrefour-galicia-12",
  stores: ["carrefour"],
  channels: ["online"],
  weekdays: [],
  dates: ["2026-11-12"],
  benefit: { type: "porcentaje", pct: 15 },
  settlement: "en-el-acto",
  caps: [],
  requires: [{ issuers: ["galicia"] }],
  excludes: [],
  stacking: { withStoreOffers: "no-dice" },
  validFrom: "2026-11-01",
  validTo: "2026-11-30",
  title: "15 % con Galicia",
  conditions: [],
  legalUrl: "https://example.com/legal",
  sources: [],
  verifiedAt: "2026-11-08T09:00:00-03:00",
  confidence: "alta",
};
// Published on the 8th: fresh on the flow's day, but "from the future" for the phone's clock.
const mockFeed: Partial<PromoFeed> = { schema: 1, generatedAt: "2026-11-08T09:00:00-03:00", staleAfter: "2026-11-11T09:00:00-03:00", sources: [], issuers: [], promos: [mockPromo] };
jest.mock("@/lib/promos/feed", () => ({ ...jest.requireActual("@/lib/promos/feed"), usePromoFeed: () => ({ feed: mockFeed }) }));

// Loaded with the file, not inside the test: under a busy run the first load alone went past its 5 s.
const { WalletCounter } = require("@/features/promos/WalletStep");
const { SuperStep } = require("@/features/onboarding/steps/SuperStep");

const picks = { banks: [{ issuer: "galicia", cards: ["no-se" as const] }], wallets: [], storeCards: [], none: false };
const text = (root: ReturnType<typeof createRoot>) => JSON.stringify(root.container.toJSON());

beforeEach(() => jest.useFakeTimers({ now: new Date("2026-11-01T10:00:00-03:00") }));
afterEach(() => jest.useRealTimers());

it("the counter and the store step use the flow's day, and follow it when it changes", async () => {
  const d = { ...newDraft(), wallet: picks };
  const now = Date.parse("2026-11-08T10:00:00-03:00");
  const root = createRoot();
  const both = (today: string, at: number) => (
    <>
      <WalletCounter picks={picks} today={today} now={at} />
      <SuperStep d={d} set={() => {}} today={today} now={at} />
    </>
  );

  await act(async () => root.render(both("2026-11-08", now)));
  expect(text(root)).toContain("1 promo esta semana en Carrefour");
  expect(text(root)).toContain("Jueves 12 15 % con Galicia");
  expect(text(root)).not.toContain("a confirmar");

  // A week later (the 15th to the 21st): the 12th is gone from both, and the feed is old for both.
  const later = Date.parse("2026-11-15T10:00:00-03:00");
  await act(async () => root.render(both("2026-11-15", later)));
  expect(text(root)).toContain("Todavía ninguna promo online para lo que marcaste");
  expect(text(root)).not.toContain("15 % con Galicia");
  await act(async () => root.unmount());
});
