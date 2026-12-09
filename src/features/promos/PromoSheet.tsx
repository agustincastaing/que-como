// The detail of a day's promo: the sum step by step, the
// conditions in our words, who confirmed it and when, the legal link, and two
// actions: "Ya usé el tope" (stops counting it this period) and "¿No te lo
// aplicaron?" (stops counting it on this phone). Low-confidence promos,
// cuotas and minimums not reached show here and only here.

import { CreditCard, ExternalLink, Flag, Info } from "@/components/ui/icons";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { Button, Disclosure, RollingNumber, Sheet, T, tapHaptic, Tappable } from "@/components/ui";
import { track } from "@/lib/analytics";
import { getState, setState } from "@/lib/app-state";
import { formatArs } from "@/lib/format";
import {
  benefitShort,
  cap1,
  capsPhrase,
  dayLong,
  exclusionLabel,
  methodPhrase, payWith,
  optionTitle,
  pesosWords,
  sourcesPhrase,
  storeName,
  storeShort,
  verifiedPhrase,
} from "@/lib/promos/copy";
import { capKey, type DayPlan, type Mention, type Option } from "@/lib/promos/engine";
import { reportPromo, unreportPromo } from "@/lib/promos/local";
import type { Cap, CapUsage, Issuer } from "@/lib/promos/types";
import type { StoreId } from "@/lib/types";
import { showToast } from "@/lib/ui-store";
import { makeStyles, radius, useColors } from "@/theme";
import { openInApp } from "@/lib/open-link";

const PERIOD_NOW: Record<Exclude<Cap["period"], "compra">, string> = { dia: "hoy", semana: "esta semana", mes: "este mes", vigencia: "en esta promo" };
/** "este mes"; nothing for a per-purchase cap (it has no period to have used). */
const periodNow = (p: Cap["period"] | undefined) => (p && p !== "compra" ? PERIOD_NOW[p] : undefined);

interface Props {
  plan: DayPlan | null;
  /** The option shown first (the day's best, or the one tapped). */
  option: Option | null;
  /** For `option` at another store: how much less it comes to than the person's own store that day (the card's figure). */
  versus?: { store: StoreId; amount: number } | null;
  issuers: ReadonlyMap<string, Issuer>;
  ownStore: StoreId;
  onClose: () => void;
}

export function PromoSheet({ plan, option, versus, issuers, ownStore, onClose }: Props) {
  const s = useStyles();
  const [picked, setPicked] = useState<Option | null>(null);
  const shown = picked && plan?.options.includes(picked) ? picked : (option ?? plan?.best ?? null);
  const close = () => {
    setPicked(null);
    onClose();
  };
  // Once per opening: which store and bank the promo people look at is for.
  const opened = useRef(false);
  useEffect(() => {
    if (!plan || !shown) {
      opened.current = false;
      return;
    }
    if (opened.current) return;
    opened.current = true;
    track("Promo Opened", { store: shown.store, issuer: shown.applied[0]?.promo.requires.flatMap((r) => r.issuers ?? [])[0] ?? null });
  }, [plan, shown]);
  const caps = shown ? periodicCaps(shown) : [];
  // At another store, what resolves it leads: taking the list there. "Ya usé el tope" (the rare case) moves beside the sum.
  const elsewhere = !!shown && shown.store !== ownStore;
  const usedLabel = caps.length > 0 ? `Ya usé el tope ${periodNow(caps[0].cap.period)}` : null;
  const footer = shown ? (
    <View style={s.gap4}>
      {elsewhere ? (
        <Button
          label={`Pasar mi lista a ${storeShort(shown.store)}`}
          accessibilityHint="Rearma la lista con sus productos y precios. Tu semana no cambia."
          onPress={() => {
            // One tap rebuilds the whole list at another store: like every change that size, it can be taken back.
            const prev = getState().store;
            setState({ store: shown.store });
            track("Store Switched", { from: prev, to: shown.store, source: "promo" });
            showToast(`Pasamos tu lista a ${storeName(shown.store)}.`, { label: "Deshacer", onClick: () => setState({ store: prev }) });
            close();
          }}
        />
      ) : (
        usedLabel && <Button variant="secondary" fullWidth label={usedLabel} onPress={() => markCapUsed(shown, close)} />
      )}
    </View>
  ) : undefined;
  const hasFooter = !!shown && (elsewhere || !!usedLabel);
  return (
    <Sheet fit open={!!plan} onClose={close} title={shown ? optionTitle(shown, issuers) : "Sin promo ese día"} footer={hasFooter ? footer : undefined}>
      {plan && <Body plan={plan} shown={shown} versus={shown === option ? (versus ?? null) : null} issuers={issuers} onPick={setPicked} onReport={shown ? () => report(shown, close) : null} onUsed={elsewhere && usedLabel && shown ? { label: usedLabel, run: () => markCapUsed(shown, close) } : null} />}
    </Sheet>
  );
}

function FlagIcon() {
  const c = useColors();
  return <Flag size={18} color={c.inkMuted} />;
}

function Body({ plan, shown, versus, issuers, onPick, onUsed, onReport }: { versus: { store: StoreId; amount: number } | null; /** The rare way out, at the end of the sheet: not pinned over its content. */ onReport: (() => void) | null; plan: DayPlan; shown: Option | null; issuers: ReadonlyMap<string, Issuer>; onPick: (o: Option) => void; onUsed: { label: string; run: () => void } | null }) {
  const s = useStyles();
  // One line per store, bank and promo: two cards of the same bank paying the same promo are the same option.
  const sig = (o: Option) => `${o.store}|${o.match.method.issuer}|${o.match.via ?? ""}|${o.applied.map((a) => a.promo.id).join("+")}`;
  const seen = new Set(shown ? [sig(shown)] : []);
  const others = plan.options.filter((o) => (seen.has(sig(o)) ? false : (seen.add(sig(o)), true))).slice(0, 3);
  return (
    <View>
      <T v="caps" style={s.marginTop2}>
        {dayLong(plan.day)}
        {shown ? ` · ${storeShort(shown.store)} online` : ""}
      </T>
      {shown ? <Detail o={shown} versus={versus} issuers={issuers} onUsed={onUsed} /> : <T tone="muted" style={s.marginTop12}>Ese día no hay promos online que podamos contar para tus medios.</T>}

      {(others.length > 0 || plan.mentions.length > 0) && (
        <View style={s.marginTop24}>
          <T weight="bold" accessibilityRole="header">
            También ese día
          </T>
          {others.map((o) => (
            <Tappable
              key={`${o.store}-${o.match.method.id}-${o.applied.map((a) => a.promo.id).join("+")}`}
              accessibilityRole="button"
              accessibilityLabel={`${optionTitle(o, issuers)} en ${storeShort(o.store)}, ${methodPhrase(o.match, issuers)}: ${o.settlement === "reintegro" ? "te devuelven" : "ahorrás"} ${pesosWords(o.savings)}`}
              onPress={() => {
                tapHaptic();
                onPick(o);
              }}
              style={s.other}
            >
              <View style={s.fill}>
                <T v="bodySm" weight="semibold">
                  {optionTitle(o, issuers)}
                  {o.store === shown?.store ? "" : ` en ${storeShort(o.store)}`}
                </T>
                {/* Only when it adds the card or a condition to the title's «con Provincia». */}
                {(methodPhrase(o.match, issuers).replace(/^con la /, "con ") !== `con ${payWith(o.match, issuers)}` || !!o.conditional) && (
                  <T v="meta" tone="muted">
                    {[cap1(methodPhrase(o.match, issuers)), o.conditional].filter(Boolean).join(" · ")}
                  </T>
                )}
              </View>
              <T v="bodySm" weight="semibold" tone="albahaca" tabular>
                −{formatArs(o.savings)}
              </T>
            </Tappable>
          ))}
          {plan.mentions.map((m) => (
            <MentionRow key={`${m.promo.id}-${m.store}-${m.why}`} m={m} />
          ))}
        </View>
      )}
      {onReport && <Button variant="quiet" fullWidth label="¿No te lo aplicaron?" icon={<FlagIcon />} onPress={onReport} style={s.marginTop12} />}
    </View>
  );
}

/** "Tope $8.000" in the feed's own words → "Tope $ 8.000", as every other figure in the app. */
const spacedPesos = (line: string) => line.replace(/\$(\d)/g, "$\u00a0$1");

function Detail({ o, versus, issuers, onUsed }: { o: Option; versus: { store: StoreId; amount: number } | null; issuers: ReadonlyMap<string, Issuer>; onUsed: { label: string; run: () => void } | null }) {
  const s = useStyles();
  const c = useColors();
  const main = o.applied[0].promo;
  const sources = sourcesPhrase(main);
  const host = hostOf(main.legalUrl);
  const days = main.refundWithinDays;
  const offers = main.stacking.withStoreOffers;
  // The fine print, folded under one line: nothing dropped, nothing to read unless it's wanted.
  // Only what isn't already in sight: the cap is on the discount's row, "en el acto" is the sum itself, and
  // "aplican exclusiones" adds nothing once the excluded aisles are rows of the sum or a condition names them.
  const conditions = o.applied
    .flatMap((a) => a.promo.conditions)
    // ("Solo online" is the sheet's first line: «… · Carrefour online».)
    .filter((line) => !/^tope\b/i.test(line.trim()) && !/^solo online\.?$/i.test(line.trim()) && !(o.settlement !== "reintegro" && /en el acto/i.test(line)));
  const exclusionsSaid = o.excluded.length > 0 || conditions.some((line) => /no incluye|excluye/i.test(line));
  const fine = [
    main.excludes.length && !exclusionsSaid ? "Aplican exclusiones" : "",
    offers === false ? "No se suma a las ofertas del súper" : offers === "no-dice" ? "Puede no sumarse a las ofertas del súper" : "",
    ...conditions,
  ].filter(Boolean);
  return (
    <View>
      <View style={s.sum}>
        <SumRow first label={versus ? `Tu compra en ${storeShort(o.store)}` : "Tu compra"} value={formatArs(o.total)} />
        {o.excluded.map((e) => (
          <SumRow key={e.tag} label={`${exclusionLabel(e.tag)}: no entra en la promo`} value={formatArs(e.amount)} muted />
        ))}
        {o.applied.map((a, i) => {
          const periodic = a.promo.caps.find((cap) => cap.period !== "compra");
          const note = a.cappedBy
            ? "Con esta compra llegás al tope."
            : periodic && a.unknownUse
              ? "Si ya usaste parte del tope, ahorrás menos."
              : a.used !== undefined
                ? `${cap1(periodNow(periodic?.period) ?? "")} usaste ${formatArs(a.used)}`
                : undefined;
          return (
            <SumRow
              key={a.promo.id}
              label={`${benefitShort(a.promo)}${i > 0 ? " extra" : ""} ${i === 0 ? methodPhrase(o.match, issuers) : a.promo.title.replace(/^[\d,.]+ %\s*/, "")}, ${capsPhrase(a.promo)}`}
              value={`−${formatArs(a.amount)}`}
              accessibleValue={`menos ${pesosWords(a.amount)}`}
              green
              note={note}
            />
          );
        })}
        <SumRow label="Te sale" value={formatArs(o.net)} strong />
        {/* The figure the card led with, where the sum that backs it is. */}
        {versus && <SumRow label={`Menos que en ${storeShort(versus.store)}`} value={`${o.upTo ? "hasta " : ""}${formatArs(versus.amount)}`} muted />}
      </View>

      {/* The rare case, kept within reach but quiet: it must not compete with the sheet's one action. */}
      {onUsed && (
        <Tappable accessibilityRole="button" onPress={onUsed.run} hitSlop={6} style={s.used}>
          <T v="bodySm" tone="muted" style={s.underline}>
            {onUsed.label}
          </T>
        </Tappable>
      )}

      {/* "En el acto" is the sum above ("Te sale"): only a refund, charged whole first, needs its own sentence. */}
      {o.settlement === "reintegro" && (
        <T v="bodySm" tone="muted" style={s.marginTop12}>
          Al pagar te cobran {formatArs(o.total)} y te devuelven {o.upTo ? "hasta " : ""}
          {formatArs(o.savings)}
          {days ? ` en hasta ${days} días` : " después"}.
        </T>
      )}

      {/* «Online» is on the sheet's first line; only a condition of the card needs its own. */}
      {!!o.conditional && <Line icon={<CreditCard size={18} color={c.inkMuted} />}>{cap1(o.conditional)}.</Line>}
      {fine.length > 0 && (
        <Disclosure label={`Condiciones (${fine.length})`} icon={<Info size={18} color={c.inkMuted} />} style={s.marginTop4}>
          {fine.map((line, i) => (
            <T key={i} v="bodySm" tone="muted" style={s.fine}>
              · {spacedPesos(line)}
            </T>
          ))}
        </Disclosure>
      )}

      <View style={s.verified}>
        <T v="meta" tone="muted">
          {sources ? `${o.confidence === "alta" ? "Confirmada por" : "Según"} ${sources} · verificado ` : "Verificado "}
          {verifiedPhrase(main.verifiedAt)}
        </T>
      </View>
      {host && (
        <Tappable
          accessibilityRole="link"
          accessibilityHint="Abre las bases y condiciones"
          onPress={() => openInApp(main.legalUrl, { tint: c.accent, system: true })}
          style={s.legal}
        >
          <T v="bodySm" tone="accent" weight="semibold">
            Ver legales
          </T>
          <ExternalLink size={16} color={c.accent} />
        </Tappable>
      )}
    </View>
  );
}

function SumRow({ label, value, note, muted, green, strong, first, accessibleValue }: { label: string; value: string; note?: string; muted?: boolean; green?: boolean; strong?: boolean; first?: boolean; accessibleValue?: string }) {
  const s = useStyles();
  return (
    <View style={[s.sumRow, strong && s.sumTotal, first && s.sumFirst]} accessible accessibilityLabel={`${label}: ${accessibleValue ?? value}${note ? `. ${note}` : ""}`}>
      <View style={s.fill}>
        <T v={strong ? "title" : "bodySm"} tone={muted ? "muted" : "ink"}>
          {label}
        </T>
        {note && (
          <T v="meta" tone="muted" style={s.marginTop2}>
            {note}
          </T>
        )}
      </View>
      {strong ? (
        // «Te sale»: picking another option in «También ese día» rolls it to the new figure.
        <RollingNumber v="title" weight="semibold" tone={green ? "albahaca" : muted ? "muted" : "ink"} text={value} />
      ) : (
        <T v="bodySm" weight="semibold" tabular tone={green ? "albahaca" : muted ? "muted" : "ink"}>
          {value}
        </T>
      )}
    </View>
  );
}

function Line({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  const s = useStyles();
  return (
    <View style={s.pair}>
      <View style={s.marginTop2}>{icon}</View>
      <T v="bodySm" style={s.fill}>
        {children}
      </T>
    </View>
  );
}

function MentionRow({ m }: { m: Mention }) {
  const s = useStyles();
  const text =
    m.why === "cuotas"
      ? `${m.promo.title} en ${storeShort(m.store)}: no bajan el total.`
      : m.why === "baja"
        ? `${m.promo.title} en ${storeShort(m.store)}: sin confirmar, no la contamos.`
        : m.why === "minimo"
          ? `${m.promo.title} en ${storeShort(m.store)}: te faltan ${formatArs(m.shortBy ?? 0)} para el mínimo.`
          : `${m.promo.title} en ${storeShort(m.store)}: ya llegaste al tope.`;
  return (
    <View style={s.other}>
      <T v="bodySm" tone="muted" style={s.fill}>
        {text}
      </T>
    </View>
  );
}

function hostOf(url: string) {
  const m = url.match(/^https:\/\/(?:www\.)?([^/]+)/i);
  return m ? m[1] : null;
}

function periodicCaps(o: Option) {
  return o.applied.flatMap((a) => a.promo.caps.filter((cap) => cap.period !== "compra").map((cap) => ({ promo: a.promo, cap })));
}

/** "Ya usé el tope": the periodic caps of what's applied count as used up until the period ends. */
function markCapUsed(o: Option, close: () => void) {
  const before = getState().capUsage;
  const now = new Date().toISOString();
  const marks: CapUsage[] = periodicCaps(o).map(({ promo, cap }) => ({ key: capKey(promo, o.match, cap, o.day), used: cap.amount, origin: "agotado", updatedAt: now }));
  setState((st) => ({ capUsage: [...st.capUsage.filter((u) => !marks.some((m) => m.key === u.key)), ...marks] }));
  close();
  showToast("No la contamos hasta que se renueve el tope.", {
    label: "Deshacer",
    onClick: () => setState({ capUsage: before }),
  });
}

/** "¿No te lo aplicaron?": stops counting those promos on this phone. */
function report(o: Option, close: () => void) {
  const ids = o.applied.map((a) => a.promo.id);
  ids.forEach(reportPromo);
  close();
  showToast("Ya no la contamos.", {
    label: "Deshacer",
    onClick: () => ids.forEach(unreportPromo),
  });
}

const useStyles = makeStyles((c) => ({
  sum: { marginTop: 16, paddingHorizontal: 16, paddingVertical: 4, borderRadius: radius.md, backgroundColor: c.enamelSunken },
  sumRow: { flexDirection: "row", alignItems: "flex-start", gap: 12, paddingVertical: 12, borderTopWidth: 1, borderTopColor: c.line },
  sumTotal: { paddingVertical: 14 },
  sumFirst: { borderTopWidth: 0 },
  verified: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8, marginTop: 12 },
  used: { alignSelf: "flex-start", justifyContent: "center", minHeight: 44, marginTop: 2 },
  underline: { textDecorationLine: "underline" },
  fine: { marginTop: 4, paddingLeft: 30 },
  marginTop4: { marginTop: 4 },
  legal: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44, alignSelf: "flex-start" },
  other: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 52, paddingVertical: 10, borderTopWidth: 1, borderTopColor: c.line },
  gap4: { gap: 4 },
  marginTop2: { marginTop: 2 },
  marginTop12: { marginTop: 12 },
  marginTop24: { marginTop: 24 },
  fill: { flex: 1 },
  pair: { flexDirection: "row", gap: 12, marginTop: 12 },
}));
