// "¿Cuándo arrancamos?": start the day after the best shopping
// day, or today. Shown only when the difference is worth it (start.ts).

import { useState } from "react";
import { View } from "react-native";
import { Button, OptionCard, Sheet, T } from "@/components/ui";
import { formatArs } from "@/lib/format";
import { benefitShort, dayWithDate, methodPhrase, payWith, pesosWords, roughly, storeShort, weekdayWord } from "@/lib/promos/copy";
import { isoDay, todayIso } from "@/lib/calendar";
import type { Issuer } from "@/lib/promos/types";
import type { StartSuggestion } from "./start";
import { makeStyles } from "@/theme";

interface Props {
  suggestion: StartSuggestion | null;
  issuers: ReadonlyMap<string, Issuer>;
  /** `start` null = today. */
  onConfirm: (start: Date | null) => void;
  onClose: () => void;
  /** The primary's label ("Armar mi semana"). */
  action?: string;
  /** Last day the person picked (ISO): both options end there, and the sheet says so. */
  endsOn?: string;
  /** What a week from that day (ISO) to `endsOn` plans ("3 cenas"), next to each option. */
  mealsFrom?: (start: string) => string;
}

export function StartSheet({ suggestion, issuers, onConfirm, onClose, action = "Armar mi semana", endsOn, mealsFrom }: Props) {
  const [choice, setChoice] = useState<"promo" | "hoy">("promo");
  const sug = suggestion;
  const footer = sug ? <Button label={action} onPress={() => onConfirm(choice === "promo" ? sug.start : null)} /> : undefined;
  return (
    <Sheet open={!!sug} onClose={onClose} title="¿Cuándo arrancamos?" footer={footer}>
      {sug && <Body sug={sug} issuers={issuers} choice={choice} setChoice={setChoice} endsOn={endsOn} mealsFrom={mealsFrom} />}
    </Sheet>
  );
}

function Body({ sug, issuers, choice, setChoice, endsOn, mealsFrom }: { sug: StartSuggestion; issuers: ReadonlyMap<string, Issuer>; choice: "promo" | "hoy"; setChoice: (c: "promo" | "hoy") => void; endsOn?: string; mealsFrom?: (start: string) => string }) {
  const s = useStyles();
  const { best, today } = sug;
  const main = best.applied[0].promo;
  const startDay = isoDay(sug.start);
  const back = best.settlement === "reintegro" ? "te devuelven" : "ahorrás";
  const bestHelper = `Comprás el ${weekdayWord(best.day)} · ${back} unos ${formatArs(roughly(best.savings))}`;
  const todayHelper = today ? `Comprás hoy · ${methodPhrase(today.match, issuers)}, unos ${formatArs(roughly(today.savings))}` : "Comprás hoy · sin promo para tus medios";
  return (
    <View>
      <T tone="muted" style={s.marginTop4}>
        Tu mejor día para comprar es el{" "}
        <T weight="bold" tone="ink">
          {dayWithDate(best.day)}
        </T>
        : {benefitShort(main)} en {storeShort(best.store)} con {payWith(best.match, issuers)}. Si arrancás el {weekdayWord(startDay)}, comprás todo fresco el día de la promo.
      </T>
      <View accessibilityRole="radiogroup" accessibilityLabel="Cuándo arranca tu semana" style={s.gap10MarginTop20}>
        <OptionCard
          selected={choice === "promo"}
          onPress={() => setChoice("promo")}
          label={`Arrancar el ${dayWithDate(startDay)}${mealsFrom ? ` · ${mealsFrom(startDay)}` : ""}`}
          a11yHelper={`Comprás el ${weekdayWord(best.day)}, ${back} unos ${pesosWords(roughly(best.savings))}`}
          helper={
            <T v="label" tone="albahaca" style={s.marginTop2}>
              {bestHelper}
            </T>
          }
        />
        <OptionCard selected={choice === "hoy"} onPress={() => setChoice("hoy")} label={`Arrancar hoy${mealsFrom ? ` · ${mealsFrom(todayIso())}` : ""}`} helper={todayHelper} />
      </View>
      {endsOn && (
        <T v="bodySm" tone="muted" style={s.marginTop16}>
          Elijas la que elijas, tu semana termina el {dayWithDate(endsOn)}.
        </T>
      )}
      <T v="meta" tone="faint" style={endsOn ? s.marginTop8 : s.marginTop16}>
        Con precios estimados de {storeShort(best.store)}: el número exacto lo ves en Compras.
      </T>
    </View>
  );
}

const useStyles = makeStyles(() => ({
  marginTop4: { marginTop: 4 },
  gap10MarginTop20: { gap: 10, marginTop: 20 },
  marginTop2: { marginTop: 2 },
  marginTop16: { marginTop: 16 },
  marginTop8: { marginTop: 8 },
}));
