// «¿Llegó todo al carrito?» (lib/handoff-followup.ts): asked once after a
// handoff. «Sí, ya está» notes the week as bought and, the first time, offers
// the reminders in the same sheet; «Faltaron cosas» shows what we know didn't
// go in and copies it (and keeps those packs out of next week's pantry). When
// Coto stopped partway, it opens on what's left to load instead. Used on its
// own (back from a store's site) and inside the handoff sheet (Coto's WebView closed).

import * as Clipboard from "expo-clipboard";
import { useIsFocused } from "expo-router";
import { CircleCheck, Copy, ShoppingCart } from "@/components/ui/icons";
import { type ReactNode, useEffect, useState } from "react";
import { View } from "react-native";
import { Button, notifyHaptic, Sheet, T } from "@/components/ui";
import { OFFER_TITLE, OfferButtons, ReminderPitch, useOfferAnswers } from "@/features/reminders/RemindersOffer";
import { type FollowUpAnswer, track } from "@/lib/analytics";
import { getState, markShopped } from "@/lib/app-state";
import { clearSent, endFollowUp, FOLLOW_UP_MAX_MS, type Handoff, laterFollowUp, useHandoffFollowUp } from "@/lib/handoff-followup";
import { showToast } from "@/lib/ui-store";
import { makeStyles, useColors } from "@/theme";
import type { DisplayLine } from "./model";

type Step = "ask" | "missing" | "left" | "reminders";

export const BOUGHT = "Listo. Lo que sobre de los paquetes lo sumamos a tu despensa.";
/** «Sí, ya está» when the plan changed since the handoff: nothing is noted, so nothing is promised. */
const DONE = "Listo.";

/** Ingredient ids of the store products named (Coto reports its failures by product name). */
export function productIngredients(lines: readonly Pick<DisplayLine, "ingredientId" | "resolved">[], names: readonly string[]): string[] {
  const wanted = new Set(names);
  return [...new Set(lines.flatMap((l) => (l.resolved?.status === "ok" && l.resolved.product && wanted.has(l.resolved.product.name) ? [l.ingredientId] : [])))];
}

interface FollowUpArgs {
  /** Changes with every handoff: the questions start over. */
  id: number | string;
  handoff: Omit<Handoff, "at" | "again">;
  /** Answered. */
  onDone: () => void;
  /** «Después lo veo». */
  onLater: () => void;
  /** Coto: open it again to load what's left. */
  onResume?: () => void;
  /** The question is on screen (until then, nothing about the reminders is read). */
  active: boolean;
}

export interface FollowUpView {
  title: string;
  body: ReactNode;
  footer: ReactNode;
  /** The sheet was closed without a button: «Después lo veo» while still asking, done once answered. */
  dismiss: () => void;
}

/** The question's title, body and footer, for whichever sheet shows it. */
export function useFollowUp({ id, handoff, onDone, onLater, onResume, active }: FollowUpArgs): FollowUpView {
  const s = useStyles();
  const c = useColors();
  const { short, missing, missingIds = [], left = [], listText, planId } = handoff;
  // A load that stopped partway goes straight to what's left: «¿Llegó todo?» would be false.
  const first: Step = left.length ? "left" : "ask";
  const [step, setStep] = useState<Step>(first);
  const [seen, setSeen] = useState(id);
  const [noted, setNoted] = useState(true);
  if (seen !== id) {
    setSeen(id);
    setStep(first);
  }
  const answers = useOfferAnswers(onDone, active, "follow_up");
  // The store in use is the one the list went to (the handoff only keeps its short name).
  const answered = (answer: FollowUpAnswer) => track("Handoff Follow-Up Answered", { store: getState().store, answer });

  /** Some of it went into the cart: the week counts as bought, minus what never got there. */
  const note = () => markShopped({ planId, notBought: missingIds });

  const yes = () => {
    answered("all");
    clearSent(getState().store);
    const ok = note();
    setNoted(ok);
    notifyHaptic("success");
    if (answers.offer) setStep("reminders");
    else {
      showToast(ok ? BOUGHT : DONE);
      onDone();
    }
  };

  const missed = () => {
    answered("missing");
    note();
    setStep("missing");
  };

  const copy = async () => {
    const text = missing.length ? `Falta en ${short}:\n${missing.map((n) => `• ${n}`).join("\n")}` : listText;
    try {
      await Clipboard.setStringAsync(text);
      if (step === "left") note();
      track("List Shared", { method: missing.length ? "copy_missing" : "copy", store: getState().store });
      notifyHaptic("success");
      showToast(missing.length ? "Copiamos lo que falta." : "Copiamos la lista.");
      onDone();
    } catch {
      showToast("No pudimos copiar. Probá de nuevo.");
    }
  };

  const copyButton = (variant?: "secondary") => (
    <Button
      variant={variant}
      fullWidth={!!variant}
      label={missing.length ? "Copiar lo que falta" : "Copiar la lista"}
      icon={<Copy size={18} color={variant ? c.ink : c.onCobalt} />}
      onPress={copy}
    />
  );
  const names = (list: readonly string[]) => (
    <View style={s.list}>
      {list.map((name) => (
        <T key={name} accessibilityLabel={name}>
          · {name}
        </T>
      ))}
    </View>
  );

  if (step === "reminders") {
    return {
      title: OFFER_TITLE,
      body: (
        <View style={s.gap16}>
          <View style={s.row} accessible>
            <CircleCheck size={20} color={c.albahaca} />
            <T v="bodySm" weight="semibold" style={s.fill}>
              {noted ? BOUGHT : DONE}
            </T>
          </View>
          <ReminderPitch />
        </View>
      ),
      footer: <OfferButtons busy={answers.busy} onAccept={answers.accept} onDismiss={answers.dismiss} />,
      dismiss: onDone,
    };
  }

  if (step === "left") {
    const others = missing.filter((n) => !left.includes(n));
    return {
      title: left.length === 1 ? "Falta 1 por cargar" : `Faltan ${left.length} por cargar`,
      body: (
        <View style={s.gap8}>
          <T tone="muted">
            La carga se cortó antes de terminar. {left.length === 1 ? "Este no llegó" : "Estos no llegaron"} al carrito de {short}:
          </T>
          {names(left)}
          {others.length > 0 && (
            <>
              <T tone="muted">{others.length === 1 ? "Y este no entró:" : "Y estos no entraron:"}</T>
              {names(others)}
            </>
          )}
        </View>
      ),
      footer: (
        <View style={s.gap8}>
          {onResume && <Button label="Seguir cargando" icon={<ShoppingCart size={18} color={c.onCobalt} />} onPress={onResume} />}
          {copyButton(onResume ? "secondary" : undefined)}
          <Button variant="link" label="Después lo veo" onPress={onLater} style={s.center} />
        </View>
      ),
      dismiss: onLater,
    };
  }

  if (step === "missing") {
    return {
      title: missing.length ? "Lo que falta buscar" : "Copiá la lista",
      body: missing.length ? (
        <View style={s.gap8}>
          <T tone="muted">
            {missing.length === 1
              ? `Este no entró al carrito de ${short}. Buscalo a mano o compralo en otro lado.`
              : `Estos no entraron al carrito de ${short}. Buscalos a mano o compralos en otro lado.`}
          </T>
          {names(missing)}
        </View>
      ) : (
        <T tone="muted">No sabemos qué no entró. Copiá la lista y fijate en el carrito de {short} qué falta.</T>
      ),
      footer: (
        <View style={s.gap8}>
          {copyButton()}
          <Button variant="link" label="Listo" onPress={onDone} style={s.center} />
        </View>
      ),
      dismiss: onDone,
    };
  }

  return {
    title: `¿Llegó todo al carrito de ${short}?`,
    body: <T tone="muted">Fijate en el carrito de {short}. Si faltó algo, te decimos qué buscar a mano.</T>,
    footer: (
      <View style={s.gap8}>
        <Button label="Sí, ya está" onPress={yes} />
        <Button variant="secondary" fullWidth label="Faltaron cosas" onPress={missed} />
        <Button
          variant="link"
          label="Después lo veo"
          onPress={() => {
            answered("later");
            onLater();
          }}
          style={s.center}
        />
      </View>
    ),
    dismiss: () => {
      answered("dismissed");
      onLater();
    },
  };
}

const EMPTY: Omit<Handoff, "at"> = { short: "", missing: [], listText: "" };

/**
 * Compras: the question when the person comes back from a store's site. Only
 * while Compras is in view (a notification may bring them back onto a recipe):
 * until then it waits.
 */
export function FollowUpSheet() {
  const asking = useHandoffFollowUp();
  const focused = useIsFocused();
  // The last handoff asked about stays while the sheet slides out.
  const [last, setLast] = useState<Handoff | null>(asking);
  if (asking && asking !== last) setLast(asking);
  const h = asking ?? last;
  const open = !!asking && focused;
  // One that waited past the handoff's window (Compras never came into view) is dropped.
  useEffect(() => {
    if (asking && focused && Date.now() - asking.at > FOLLOW_UP_MAX_MS) endFollowUp();
  }, [asking, focused]);
  const later = () => laterFollowUp(asking);
  const fu = useFollowUp({ id: h?.at ?? 0, handoff: h ?? EMPTY, onDone: endFollowUp, onLater: later, active: open });
  if (!h) return null;
  return (
    <Sheet open={open} onClose={fu.dismiss} title={fu.title} footer={fu.footer}>
      {fu.body}
    </Sheet>
  );
}

const useStyles = makeStyles(() => ({
  gap8: { gap: 8 },
  gap16: { gap: 16 },
  row: { flexDirection: "row", alignItems: "center", gap: 10 },
  fill: { flex: 1 },
  list: { gap: 4, paddingLeft: 4 },
  center: { alignSelf: "center" },
}));
