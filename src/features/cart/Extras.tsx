// «Otras cosas»: the last aisle of the list to buy in person, with what the person adds by hand, and the row of
// Compras that leads to it. What it is and its limits: lib/extras.ts. The words typed here never go in an event.

import { memo, useCallback, useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Keyboard, type TextInputInstance, View } from "react-native";
import { Chip, IconButton, notifyHaptic, T, tapHaptic, Tappable, TextField } from "@/components/ui";
import { ChevronRight, Plus, WheatOff, X } from "@/components/ui/icons";
import { track } from "@/lib/analytics";
import { getState, setState } from "@/lib/app-state";
import { addExtra, EXTRA_NAME_MAX, EXTRAS_MAX, type Extra, type ExtraSuggestion, extrasPhrase, inSentence, restoreExtra, suggestionsLeft, tickExtra, withExtras } from "@/lib/extras";
import { showToast } from "@/lib/ui-store";
import { HIT, makeStyles, useColors } from "@/theme";
import { AisleHeader } from "./AisleHeader";
import { PickMark } from "./PickMark";

/** The screen has finished coming in: the keyboard doesn't fight the push. */
const FOCUS_MS = 450;
/** After what was added has been laid out. */
const REVEAL_MS = 120;
/** Kept in sight above the field: the last thing added. */
const ROOM_ABOVE = 88;

const change = (f: (extras: Extra[]) => Extra[]) => setState((st) => ({ tweaks: withExtras(st.tweaks, f(st.tweaks.extras ?? [])) }));

interface AisleProps {
  extras: Extra[];
  /** We can't tell what a name typed by hand is: for a celiac household the aisle says to look at the labels. */
  celiac: boolean;
  /** Everything the recipes need is ticked: the last tick here ends the list. */
  restPicked: boolean;
  /** Opened to add something: goes to the field, ready to type. */
  focus: boolean;
  /** Scrolls the list to this height of its content (at most to its end). */
  scrollTo: (y: number) => void;
  onAdd: () => void;
}

export function ExtrasAisle({ extras, celiac, restPicked, focus, scrollTo, onAdd }: AisleProps) {
  const s = useStyles();
  const c = useColors();
  const [text, setText] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const input = useRef<TextInputInstance>(null);
  const at = useRef({ aisle: 0, field: 0 });
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // To the end of the list, or as far as the field stays in sight (large text, a short screen with the keyboard up).
  const reveal = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => scrollTo(Math.max(0, at.current.aisle + at.current.field - ROOM_ABOVE)), REVEAL_MS);
  }, [scrollTo]);
  useEffect(() => {
    const sub = Keyboard.addListener("keyboardDidShow", reveal);
    return () => {
      sub.remove();
      clearTimeout(timer.current);
    };
  }, [reveal]);
  useEffect(() => {
    if (!focus) return;
    const t = setTimeout(() => {
      input.current?.focus();
      // Also with a hardware keyboard, when nothing comes up.
      reveal();
    }, FOCUS_MS);
    return () => clearTimeout(t);
  }, [focus, reveal]);

  const say = (message: string) => {
    setNote(message);
    AccessibilityInfo.announceForAccessibility(message);
  };

  const add = (name: string, suggestion: ExtraSuggestion | null) => {
    const result = addExtra(getState().tweaks.extras ?? [], name);
    if (result.status === "full") return say(`Ya sumaste ${EXTRAS_MAX} cosas. Sacá alguna para sumar otra.`);
    if (!suggestion) setText("");
    if (result.status === "empty") return;
    if (result.status === "repeated") return say("Ya está en la lista.");
    setNote(null);
    change(() => result.extras);
    track("List Item Added", { source: suggestion ? "suggested" : "typed", suggestion: suggestion?.id ?? null, extras: result.extras.length });
    AccessibilityInfo.announceForAccessibility(`Sumaste ${inSentence(result.added.name)}.`);
    onAdd();
    reveal();
  };
  const submit = () => {
    // Nothing written: the key puts the keyboard away.
    if (!text.trim()) return Keyboard.dismiss();
    tapHaptic();
    add(text, null);
  };

  const onTick = useCallback(
    (id: string, on: boolean) => {
      const left = (getState().tweaks.extras ?? []).some((e) => e.id !== id && !e.picked);
      if (on && !left) notifyHaptic("success");
      else tapHaptic();
      change((list) => tickExtra(list, id, on));
      if (!on || left || !restPicked) return;
      // The toast sits where the keyboard is.
      Keyboard.dismiss();
      showToast("Listo, tenés todo.");
    },
    [restPicked],
  );
  const onRemove = useCallback((id: string) => {
    const list = getState().tweaks.extras ?? [];
    const index = list.findIndex((e) => e.id === id);
    if (index < 0) return;
    const gone = list[index];
    tapHaptic();
    Keyboard.dismiss();
    setNote(null);
    change((now) => now.filter((e) => e.id !== id));
    showToast(`Sacaste ${inSentence(gone.name)}.`, { label: "Deshacer", onClick: () => change((now) => restoreExtra(now, gone, index)) });
  }, []);

  const suggestions = suggestionsLeft(extras);
  return (
    <View onLayout={(e) => void (at.current.aisle = e.nativeEvent.layout.y)}>
      <AisleHeader title="Otras cosas" count={extras.filter((e) => !e.picked).length} total={extras.length} />
      {extras.map((e) => (
        <ExtraRow key={e.id} id={e.id} name={e.name} picked={e.picked} onTick={onTick} onRemove={onRemove} />
      ))}
      {celiac && extras.length > 0 && (
        <View style={s.tacc}>
          <WheatOff size={16} color={c.yemaInk} style={s.detail} />
          <T v="bodySm" tone="yema" weight="semibold" style={s.fill}>
            Si se come, fijate que diga Sin TACC.
          </T>
        </View>
      )}
      <View style={s.field} onLayout={(e) => void (at.current.field = e.nativeEvent.layout.y)}>
        <TextField
          ref={input}
          outlined
          boxStyle={s.box}
          icon={<Plus size={20} color={c.inkMuted} />}
          value={text}
          onChangeText={(t) => {
            setText(t);
            setNote(null);
          }}
          placeholder="Sumá lo que falte"
          accessibilityLabel="Sumá lo que falte"
          maxLength={EXTRA_NAME_MAX}
          autoCapitalize="sentences"
          clearButtonMode="never"
          returnKeyType="done"
          submitBehavior="submit"
          onSubmitEditing={submit}
        />
        {/* The keyboard's key does the same; this one is there when the keyboard was put away with something written. */}
        {!!text.trim() && (
          <IconButton label="Sumar a la lista" onPress={submit}>
            <Plus size={20} color={c.ink} />
          </IconButton>
        )}
      </View>
      {note && (
        <T v="bodySm" tone="muted" style={s.note}>
          {note}
        </T>
      )}
      {suggestions.length > 0 && (
        <View style={s.chips}>
          {suggestions.map((x) => (
            <Chip key={x.id} label={x.name} action={`Sumar ${inSentence(x.name)}`} onPress={() => add(x.name, x)} />
          ))}
        </View>
      )}
    </View>
  );
}

interface RowProps extends Extra {
  onTick: (id: string, on: boolean) => void;
  onRemove: (id: string) => void;
}

/** Ticks like the rest of the list. The ✕ is its own target, with a gap that does nothing between the two. */
const ExtraRow = memo(function ExtraRow({ id, name, picked, onTick, onRemove }: RowProps) {
  const s = useStyles();
  const c = useColors();
  return (
    <View style={s.row}>
      <Tappable accessibilityRole="checkbox" accessibilityState={{ checked: picked }} accessibilityLabel={name} onPress={() => onTick(id, !picked)} style={s.tick}>
        <PickMark on={picked} />
        <T v="title" tone={picked ? "faint" : "ink"} style={[s.fill, picked && s.struck]}>
          {name}
        </T>
      </Tappable>
      <IconButton bare label={`Sacar ${inSentence(name)}`} onPress={() => onRemove(id)}>
        <X size={18} color={c.inkMuted} />
      </IconButton>
    </View>
  );
});

/** In Compras, always there: what was added by hand, or that it can be. */
export function ExtrasRow({ extras, short, onPress }: { extras: Extra[]; short: string; onPress: () => void }) {
  const s = useStyles();
  const c = useColors();
  const n = extras.length;
  const title = n ? `Otras cosas · ${n}` : "Sumar otras cosas";
  const detail = n ? `${extrasPhrase(extras)}. ${n === 1 ? "No entra en el total ni va" : "No entran en el total ni van"} al carrito de ${short}.` : `Yerba, sal, lavandina: lo que no sale de las recetas. No va al carrito de ${short}.`;
  return (
    <Tappable accessibilityRole="button" accessibilityLabel={`${title}. ${detail}`} accessibilityHint="Abre la lista para sumar" onPress={onPress} style={s.link}>
      <View style={s.fill}>
        <T weight="semibold">{title}</T>
        <T v="bodySm" tone="muted" style={s.detail}>
          {detail}
        </T>
      </View>
      <ChevronRight size={20} color={c.inkFaint} />
    </Tappable>
  );
}

const useStyles = makeStyles((c) => ({
  row: { flexDirection: "row", alignItems: "center", gap: 16, borderBottomWidth: 1, borderBottomColor: c.line },
  tick: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 16, minHeight: 68, paddingVertical: 12 },
  struck: { textDecorationLine: "line-through" },
  field: { flexDirection: "row", alignItems: "center", gap: 12, marginTop: 16 },
  box: { flex: 1, minWidth: 0 },
  tacc: { flexDirection: "row", gap: 6, marginTop: 12 },
  note: { marginTop: 8 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 12 },
  link: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: HIT, marginTop: 24, paddingVertical: 14, borderTopWidth: 1, borderBottomWidth: 1, borderColor: c.line },
  detail: { marginTop: 2 },
  fill: { flex: 1, minWidth: 0 },
}));
