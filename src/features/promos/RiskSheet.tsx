// "Si comprás hoy, te arriesgás a perder unos $X" (docs/PROMOS.md §3): before
// handing the cart off on a worse day than the best one this week. Only what
// can be promised counts (confidence alta, no "si tenés…", a fresh feed), the
// number is rounded down, and it shows once a week per store. The person can
// ask to be reminded, or take the cart anyway.

import { Bell } from "@/components/ui/icons";
import { View } from "react-native";
import { Button, Sheet, T } from "@/components/ui";
import { formatArs } from "@/lib/format";
import { cap1, methodPhrase, pesosWords, reminderFor, storeName, weekdayWord } from "@/lib/promos/copy";
import { daysBetween } from "@/lib/calendar";
import type { Risk } from "@/lib/promos/engine";
import type { Issuer } from "@/lib/promos/types";
import { makeStyles, radius, useColors } from "@/theme";

interface Props {
  risk: Risk | null;
  issuers: ReadonlyMap<string, Issuer>;
  /** The week's first day, when it hasn't started ("arrancás el jueves"). */
  start: string | null;
  today: string;
  onRemind: () => void;
  onProceed: () => void;
  onExplain: () => void;
  onClose: () => void;
}

export function RiskSheet({ risk, issuers, start, today, onRemind, onProceed, onExplain, onClose }: Props) {
  const s = useStyles();
  const c = useColors();
  const footer = risk ? (
    <View style={s.gap8}>
      <Button label={reminderFor(risk).label} icon={<Bell size={18} color={c.onCobalt} />} onPress={onRemind} />
      <Button variant="secondary" fullWidth label="Llevar igual al carrito" onPress={onProceed} />
      <Button variant="link" label="Cómo lo calculamos" onPress={onExplain} style={s.alignSelfCenter} />
    </View>
  ) : undefined;
  return (
    <Sheet open={!!risk} onClose={onClose} title={risk ? `Si comprás hoy, te arriesgás a perder ${risk.best.upTo ? "hasta" : "unos"} ${formatArs(risk.amount)}` : ""} footer={footer}>
      {risk && <Body risk={risk} issuers={issuers} start={start} today={today} />}
    </Sheet>
  );
}

function Body({ risk, issuers, start, today }: { risk: Risk; issuers: ReadonlyMap<string, Issuer>; start: string | null; today: string }) {
  const s = useStyles();
  const { best, today: now, total } = risk;
  const back = (o: typeof best) => `${o.settlement === "reintegro" ? "te devuelven" : "ahorrás"} ${o.upTo ? "hasta " : ""}${formatArs(o.savings)}`;
  const wait = daysBetween(today, best.day);
  const note = start && best.day <= start ? `${wait === 1 ? "Es mañana" : `Te faltan ${wait === 2 ? "dos" : wait === 3 ? "tres" : wait} días`}. Igual llegás: arrancás el ${weekdayWord(start)}.` : null;
  return (
    <View>
      <View style={s.box}>
        <Row title={`Hoy, ${storeName(risk.best.store)}`} value={formatArs(now?.net ?? total)} sub={now ? `${cap1(methodPhrase(now.match, issuers))} · ${back(now)}` : "Sin promo para tus medios"} />
        <Row title={`${cap1(weekdayWord(best.day))}, ${storeName(best.store)}`} value={formatArs(best.net)} sub={`${cap1(methodPhrase(best.match, issuers))} · ${back(best)}`} good first={false} />
      </View>
      {note && (
        <T v="bodySm" tone="muted" style={s.marginTop12}>
          {note}
        </T>
      )}
      <T v="meta" tone="faint" style={s.marginTop12} accessibilityLabel={`La diferencia, redondeada para abajo: ${pesosWords(risk.amount)}.`}>
        Contamos solo promos confirmadas. El total de tu carrito no cambia: {best.settlement === "reintegro" ? "la devolución llega después." : "el descuento se aplica al pagar."}
      </T>
    </View>
  );
}

function Row({ title, value, sub, good, first = true }: { title: string; value: string; sub: string; good?: boolean; first?: boolean }) {
  const s = useStyles();
  return (
    <View style={[s.row, !first && s.rowLine]} accessible accessibilityLabel={`${title}: ${value}. ${sub}`}>
      <View style={s.rowTop}>
        <T weight="semibold" style={s.fill}>
          {title}
        </T>
        <T weight="semibold" tabular>
          {value}
        </T>
      </View>
      <T v="bodySm" tone={good ? "albahaca" : "muted"} weight={good ? "semibold" : "regular"} style={s.marginTop4}>
        {sub}
      </T>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  box: { marginTop: 12, paddingHorizontal: 16, borderRadius: radius.md, backgroundColor: c.enamelSunken },
  row: { paddingVertical: 14 },
  rowLine: { borderTopWidth: 1, borderTopColor: c.line },
  rowTop: { flexDirection: "row", alignItems: "baseline", gap: 12 },
  gap8: { gap: 8 },
  alignSelfCenter: { alignSelf: "center" },
  marginTop12: { marginTop: 12 },
  fill: { flex: 1 },
  marginTop4: { marginTop: 4 },
}));
