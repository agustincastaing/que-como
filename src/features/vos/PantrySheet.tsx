// Despensa: what's at home (tweaks.pantry), soonest to go off first. Each item
// shows how much and when it goes off; amounts step up and down, anything can
// be taken out. New things come in from Compras ("Ya lo tengo", "Ya tenés en
// casa"), the "Lo que ya tenés" step and the leftovers of each finished week.

import { Minus, Plus, X } from "@/components/ui/icons";
import { View } from "react-native";
import Animated, { Easing, FadeOut, LinearTransition, ReduceMotion } from "react-native-reanimated";
import { Button, IconButton, Sheet, T, tapHaptic } from "@/components/ui";
import { setState } from "@/lib/app-state";
import { ingredientsById } from "@/lib/catalog";
import { shortIngredientName } from "@/lib/derive";
import { formatQty } from "@/lib/format";
import { daysLeft, expiryPhrase, type Pantry, type PantryItem, pantryStep, withQty } from "@/lib/pantry";
import { DUR, makeStyles, useColors } from "@/theme";

/** A row taken out fades; the ones under it glide up (as Compras' rows do). Reduce Motion: a cut. */
const MOVE = LinearTransition.duration(240).easing(Easing.out(Easing.cubic)).reduceMotion(ReduceMotion.System);
const LEAVE = FadeOut.duration(DUR.state).reduceMotion(ReduceMotion.System);

/** Days left (counting today) under which an item is flagged as going off soon. */
const SOON_DAYS = 3;

interface Props {
  open: boolean;
  onClose: () => void;
  pantry: Pantry;
  /** "Sumar cosas": the onboarding step with the staples. */
  onAdd: () => void;
}

/** Items soonest to go off first, then by name. */
function pantryRows(pantry: Pantry, now = new Date()) {
  return Object.entries(pantry)
    .map(([id, item]) => ({ id, item, left: daysLeft(id, item, now), name: shortIngredientName(id) }))
    .sort((a, b) => a.left - b.left || a.name.localeCompare(b.name, "es"));
}

/** "3 cosas · 1 vence pronto" for the row in Vos. */
export function pantrySummary(pantry: Pantry, now = new Date()) {
  const rows = pantryRows(pantry, now);
  if (!rows.length) return "Vacía";
  const soon = rows.filter((r) => r.left <= SOON_DAYS).length;
  return `${rows.length} ${rows.length === 1 ? "cosa" : "cosas"}${soon ? ` · ${soon} ${soon === 1 ? "vence" : "vencen"} pronto` : ""}`;
}

export function PantrySheet({ open, onClose, pantry, onAdd }: Props) {
  const s = useStyles();
  const rows = pantryRows(pantry);
  const setQty = (id: string, qty: number | null) => setState((st) => ({ tweaks: { ...st.tweaks, pantry: withQty(st.tweaks.pantry, id, qty) } }));
  return (
    <Sheet fit open={open} onClose={onClose} title="Despensa" footer={<Button variant="secondary" label="Sumar cosas" onPress={onAdd} />}>
      <T v="bodySm" tone="muted" style={s.marginTop4}>
        Lo descontamos de tu lista. Lo que sobra de cada semana se suma solo.
      </T>
      {rows.length ? (
        <View style={s.marginTop12}>
          {rows.map((r, i) => (
            <PantryRow key={r.id} id={r.id} item={r.item} name={r.name} first={i === 0} onQty={(qty) => setQty(r.id, qty)} />
          ))}
        </View>
      ) : (
        <T tone="muted" style={s.marginTop24}>
          Vacía. Lo que tildes en Compras aparece acá.
        </T>
      )}
    </Sheet>
  );
}

function PantryRow({ id, item, name, first, onQty }: { id: string; item: PantryItem; name: string; first: boolean; onQty: (qty: number | null) => void }) {
  const s = useStyles();
  const c = useColors();
  const unit = ingredientsById.get(id)?.pack.unit ?? "u";
  const step = pantryStep(id);
  const left = daysLeft(id, item);
  const expiry = expiryPhrase(id, item);
  const amount = item.qty !== undefined ? formatQty(item.qty, unit) : "Tenés suficiente";
  const bump = (delta: number) => {
    if (item.qty === undefined) return;
    tapHaptic();
    onQty(Math.round((item.qty + delta * step) * 10) / 10);
  };
  return (
    <Animated.View layout={MOVE} exiting={LEAVE} style={[s.row, !first && s.rowLine]}>
      <View style={s.fillShrink} accessible accessibilityLabel={`${name}, ${amount}, ${expiry}`}>
        <T weight="semibold" numberOfLines={1}>
          {name}
        </T>
        {/* Without an amount («tenés suficiente») the line is just when it runs out. */}
        <T v="meta" tone="muted" style={s.marginTop2}>
          {item.qty !== undefined && `${amount} · `}
          <T v="meta" tone={left <= SOON_DAYS ? "tomate" : "muted"} weight={left <= SOON_DAYS ? "semibold" : undefined}>
            {item.qty !== undefined ? expiry.toLowerCase() : expiry}
          </T>
        </T>
      </View>
      {item.qty !== undefined && (
        <View style={s.controls}>
          <IconButton label={`Menos ${name.toLowerCase()}`} size={40} onPress={() => bump(-1)}>
            <Minus size={16} color={c.ink} />
          </IconButton>
          <IconButton label={`Más ${name.toLowerCase()}`} size={40} onPress={() => bump(1)}>
            <Plus size={16} color={c.ink} />
          </IconButton>
        </View>
      )}
      <IconButton
        label={`Sacar ${name.toLowerCase()} de la despensa`}
        size={40}
        bare
        onPress={() => {
          tapHaptic();
          onQty(null);
        }}
      >
        <X size={18} color={c.inkMuted} />
      </IconButton>
    </Animated.View>
  );
}

const useStyles = makeStyles((c) => ({
  row: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 64, paddingVertical: 8 },
  rowLine: { borderTopWidth: 1, borderTopColor: c.line },
  controls: { flexDirection: "row", alignItems: "center", gap: 4 },
  marginTop4: { marginTop: 4 },
  marginTop12: { marginTop: 12 },
  marginTop24: { marginTop: 24 },
  fillShrink: { flex: 1, minWidth: 0 },
  marginTop2: { marginTop: 2 },
}));
