// Vos: what we know about the household (each row edits one onboarding step),
// the pantry (Despensa), the past weeks (tap one to repeat it), reminders, appearance, about and photo credits, and "Borrar mis datos".
// No account: everything lives on this phone.

import * as Clipboard from "expo-clipboard";
import Constants from "expo-constants";
import { router, useIsFocused, useLocalSearchParams } from "expo-router";
import * as Updates from "expo-updates";
import { Ban, CalendarDays, Carrot, Clock, CreditCard, Package, Store, Users, UtensilsCrossed, CookingPot, Wallet, WheatOff } from "@/components/ui/icons";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Alert, AppState as RNAppState, Linking, Platform, Pressable, View } from "react-native";
import { Button, Disclosure, Doodle, notifyHaptic, Row, Screen, Segmented, Switch, T, Tappable, tapHaptic } from "@/components/ui";
import { analyticsId, isAnalyticsSending, setAnalyticsEnabled, setUserProps, track, useAnalyticsEnabled } from "@/lib/analytics";
import { useAppState } from "@/lib/app-state";
import { buildInfoLines, showsBuildDetail } from "@/lib/build-info";
import { recipes, recipesById } from "@/lib/catalog";
import { ALLERGEN_LABEL, DIET_LABEL, editStepHref, householdPhrase, plural, PROTEIN_LABEL, rangeLabel, shortIngredientName, TIME_LABEL, weekSummary } from "@/lib/derive";
import { disableReminders, enableReminders, getReminderPermission, scheduleTestReminder, useRemindersEnabled, type ReminderPermission } from "@/lib/notifications";
import { storeMeta } from "@/lib/store-meta";
import type { Plan, Profile } from "@/lib/types";
import { showToast } from "@/lib/ui-store";
import { cookedRecipeIds, isUpcoming, lastDay, nextWeekStart } from "@/lib/weeks";
import { wipeAll } from "@/lib/wipe";
import { getAppearance, makeStyles, setAppearance, softLayout, useColors, type AppearancePref } from "@/theme";
import { afterSheet, repeatWeek, startsPhrase } from "@/features/plan/actions";
import { seedDemo } from "./demo";
import { PantrySheet, pantrySummary } from "./PantrySheet";
import { RemovedSheet, removedSummary } from "./RemovedSheet";
import { PaymentMethodsSheet, useWalletSummary } from "@/features/promos/PaymentMethodsSheet";
import { REMINDERS_ON } from "@/features/reminders/RemindersOffer";
import { openInApp, openInSystem } from "@/lib/open-link";
import { REVIEW_URL } from "@/lib/store-review";
import { warnInDev } from "@/lib/log";
import { NOT_AFFILIATED, SUPPORT_EMAIL } from "@/lib/legal";

const edit = editStepHref;

interface LinkRowData {
  label: string;
  value: string;
  href?: string;
  onPress?: () => void;
  hint?: string;
  icon?: RowIcon;
}

/** A lucide icon component, drawn by the row in its own ink. */
type RowIcon = typeof Users;

export function VosScreen() {
  const s = useStyles();
  const app = useAppState();
  // Every tab is mounted at launch, so the empty-state doodle would finish
  // drawing before anyone sees it. Draw it the first time the tab is shown.
  const focused = useIsFocused();
  const [seen, setSeen] = useState(focused);
  if (focused && !seen) setSeen(true);
  const store = storeMeta(app?.store);
  const p = app?.profile;
  const [pantryOpen, setPantryOpen] = useState(false);
  const [walletOpen, setWalletOpen] = useState(false);
  const [removedOpen, setRemovedOpen] = useState(false);
  // /vos?sacados=1 opens the dishes taken out (from Semana's note about dishes that repeat).
  const { sacados } = useLocalSearchParams<{ sacados?: string }>();
  useEffect(() => {
    if (!sacados) return;
    // Once the tab is there: a sheet presented mid-transition gets dropped on iOS.
    afterSheet(() => setRemovedOpen(true));
    router.setParams({ sacados: undefined });
  }, [sacados]);
  const walletValue = useWalletSummary(app?.wallet ?? null);

  const week = p ? weekSummary(p, store.name) : null;
  const sections: { title: string; rows: LinkRowData[] }[] = p && week
    ? [
        {
          title: "Tu casa",
          rows: [
            { label: "Quiénes comen", value: householdPhrase(p), href: edit("hogar"), icon: Users },
            // Celiaquía isn't an allergy: the row says what the onboarding step is ("Restricciones").
            { label: "Restricciones", value: p.avoidAllergens.length ? p.avoidAllergens.map((a) => ALLERGEN_LABEL[a]).join(", ") : "Ninguna", href: edit("alergias"), icon: WheatOff },
            { label: "Cómo comen", value: DIET_LABEL[p.diet], href: edit("dieta"), icon: Carrot },
            {
              label: "No comen",
              value: [...p.dislikedProteins.map((x) => PROTEIN_LABEL[x]), ...p.dislikedIngredients.map(shortIngredientName)].join(", ") || "Nada en especial",
              href: edit("no-comen"),
              icon: Ban,
            },
            { label: "Platos que sacaste", value: removedSummary(p), onPress: () => setRemovedOpen(true), hint: "Muestra los platos que no te proponemos más", icon: UtensilsCrossed },
            { label: "Tiempo para cocinar", value: TIME_LABEL[p.time], href: edit("tiempo"), icon: Clock },
          ],
        },
        {
          title: "Tu semana",
          rows: [
            { ...week.comidas, icon: CookingPot },
            { ...week.dias, icon: CalendarDays },
            { ...week.presupuesto, icon: Wallet },
            { ...week.super, icon: Store },
            { label: "Medios de pago", value: walletValue, onPress: () => setWalletOpen(true), hint: "Bancos y billeteras para las promos", icon: CreditCard },
            { label: "Despensa", value: pantrySummary(app.tweaks.pantry), onPress: () => setPantryOpen(true), hint: "Muestra lo que tenés en casa", icon: Package },
          ],
        },
      ]
    : [];

  const confirmReset = () => {
    Alert.alert("¿Borramos todo?", "Se borran tus respuestas, la semana armada y tu lista de compras de este teléfono. No se puede deshacer.", [
      { text: "No, dejarlo", style: "cancel" },
      {
        text: "Sí, borrar todo",
        style: "destructive",
        onPress: () => {
          // The one irreversible thing in the app: the hand feels it go.
          notifyHaptic("warning");
          wipeAll("vos")
            .catch((e: unknown) => console.error("[vos] borrar todo", e))
            .finally(() => router.replace("/"));
        },
      },
    ]);
  };

  return (
    <Screen>
      <T v="headline" accessibilityRole="header">
        Vos
      </T>
      <T v="bodySm" tone="muted" style={s.marginTop6}>
        Sin cuenta: tus datos quedan en este teléfono.
      </T>

      {!p ? (
        <View style={s.empty}>
          {seen ? <Doodle name="mate" size={128} draw /> : <View style={s.width128Height128} />}
          <View style={s.emptyText}>
            <T v="titleLg" center accessibilityRole="header">
              Todavía no armamos tu semana
            </T>
            <T v="bodyLg" tone="muted" center>
              Te lleva dos minutos.
            </T>
          </View>
          <Button label="Armar mi semana" onPress={() => router.push("/empezar")} style={s.marginTop8} />
        </View>
      ) : (
        sections.map((sec) => (
          <Section key={sec.title} title={sec.title}>
            {sec.rows.map((r, i) => (
              <LinkRow key={r.label} row={r} first={i === 0} />
            ))}
          </Section>
        ))
      )}

      {p && app.history.length > 0 && <PastWeeks history={app.history} profile={p} plan={app.plan} />}

      {Platform.OS !== "web" && (
        <Section title="Recordatorios">
          <Reminders />
        </Section>
      )}

      <Section title="App">
        <Appearance />
        <UsageData />
      </Section>

      <Section title="Sobre Qué Como">
        <Disclosure variant="row" label="Cómo funciona" style={s.rowLine}>
          <T v="bodySm" tone="muted">
            Armamos la semana con {recipes.length} recetas de todos los días. Los precios salen de las páginas de cada súper en el momento en que los
            consultás y pueden cambiar.
          </T>
          <T v="bodySm" tone="muted" style={s.marginTop6}>
            Si en casa hay alergias o celiaquía, revisá siempre las etiquetas.
          </T>
          <T v="bodySm" tone="muted" style={s.marginTop6}>
            {NOT_AFFILIATED}
          </T>
        </Disclosure>
        <Credits />
        <Row label="Privacidad" hint="Abre la política de privacidad" onPress={() => router.push("/privacidad")} />
        {Platform.OS === "ios" && <Row label="Calificar Qué Como" hint="Abre el App Store para escribir una reseña" onPress={() => openInSystem(REVIEW_URL)} />}
        {SUPPORT_EMAIL && <Row label="Ayuda y contacto" hint="Abre un mail para escribirnos" onPress={() => writeToUs(SUPPORT_EMAIL!)} />}
      </Section>

      {/* Always there: a draft, the appearance or a profile set aside after an update are on this phone too. */}
      <DangerRow onPress={confirmReset} />

      {__DEV__ && <Demo />}

      {app && (
        <PantrySheet
          open={pantryOpen}
          onClose={() => setPantryOpen(false)}
          pantry={app.tweaks.pantry}
          onAdd={() => {
            setPantryOpen(false);
            afterSheet(() => router.push(edit("casa")));
          }}
        />
      )}

      {p && (
        <RemovedSheet
          open={removedOpen}
          onClose={() => setRemovedOpen(false)}
          profile={p}
          onDislikes={() => {
            setRemovedOpen(false);
            afterSheet(() => router.push(edit("no-comen")));
          }}
        />
      )}

      {app && <PaymentMethodsSheet open={walletOpen} onClose={() => setWalletOpen(false)} app={app} />}

      <BuildInfo />
    </Screen>
  );
}

/**
 * What this phone runs (version, channel, runtime, update), for testers' bug reports. Selectable, so
 * it can be copied. On the production channel only the version shows; a long-press on it adds the rest.
 */
function BuildInfo() {
  const s = useStyles();
  const input = {
    version: Constants.expoConfig?.version,
    channel: Updates.channel,
    runtimeVersion: Updates.runtimeVersion,
    updateId: Updates.updateId,
    isEmbeddedLaunch: Updates.isEmbeddedLaunch,
    updatesEnabled: Updates.isEnabled,
  };
  const [title, detail] = buildInfoLines(input);
  const [revealed, setRevealed] = useState(() => showsBuildDetail(input));
  const [anonId] = useState(() => (isAnalyticsSending() ? analyticsId() : null));
  return (
    <Pressable
      accessibilityHint={revealed ? undefined : "Mantené apretado para ver el detalle técnico"}
      onLongPress={revealed ? undefined : () => {
        tapHaptic();
        softLayout();
        setRevealed(true);
      }}
      delayLongPress={600}
      style={s.build}
    >
      <T v="meta" tone="faint" center selectable={revealed}>
        {title}
      </T>
      {revealed && (
        <T v="meta" tone="faint" center selectable>
          {detail}
        </T>
      )}
      {/* The anonymous analytics id, to put testers' phones in an «internal» cohort (docs/ANALITICA.md). */}
      {revealed && anonId && (
        <T v="meta" tone="faint" center selectable>
          Id anónimo {anonId}
        </T>
      )}
    </Pressable>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const s = useStyles();
  return (
    <View style={s.section}>
      <T v="label" tone="muted" accessibilityRole="header">
        {title}
      </T>
      <View style={s.group}>{children}</View>
    </View>
  );
}

/** Opens a mail to us; without a mail app set up, the address goes to the clipboard instead. */
function writeToUs(email: string) {
  Linking.openURL(`mailto:${email}?subject=${encodeURIComponent("Qué Como")}`).catch(() => {
    Clipboard.setStringAsync(email)
      .then(() => showToast("Copiamos el mail para que nos escribas."))
      .catch(warnInDev("no pudimos copiar el mail"));
  });
}

function DangerRow({ onPress }: { onPress: () => void }) {
  const s = useStyles();
  return (
    <Tappable accessibilityRole="button" accessibilityHint="Pide confirmación" onPress={onPress} style={s.danger}>
      <T weight="medium" tone="tomate">
        Borrar mis datos
      </T>
    </Tappable>
  );
}

function LinkRow({ row, first }: { row: LinkRowData; first: boolean }) {
  const c = useColors();
  const Icon = row.icon;
  return <Row icon={Icon ? <Icon size={20} color={c.inkMuted} /> : undefined} label={row.label} value={row.value} hint={row.hint ?? "Editar"} first={first} onPress={() => (row.onPress ? row.onPress() : row.href && router.push(row.href))} />;
}

/** "Milanesa con puré, Guiso de lentejas y 3 más" */
function dishesPhrase(ids: string[]) {
  const names = ids.map((id) => recipesById.get(id)?.name).filter((n): n is string => !!n);
  if (names.length <= 2) return names.join(" y ");
  return `${names.slice(0, 2).join(", ")} y ${names.length - 2} más`;
}

/** The weeks already cooked, newest first. Tapping one plans the same dishes again as the next week. */
function PastWeeks({ history, profile, plan }: { history: Plan[]; profile: Profile; plan: Plan | null }) {
  const confirmRepeat = (week: Plan) => {
    const ids = cookedRecipeIds(week);
    const replaces = plan && isUpcoming(plan) ? " y reemplaza la que ya planeaste" : "";
    Alert.alert(
      "¿Repetimos esta semana?",
      `Volvemos a armar sus ${plural(ids.length, "plato", "platos")}, respetando las restricciones y lo que no comen. La nueva ${startsPhrase(nextWeekStart(plan))}${replaces}.`,
      [
        { text: "No, dejarla", style: "cancel" },
        {
          text: "Sí, repetir",
          onPress: () => {
            repeatWeek(profile, week);
            router.navigate("/semana");
          },
        },
      ],
    );
  };
  return (
    <Section title="Semanas anteriores">
      {history.map((w, i) => (
        <LinkRow
          key={w.id}
          first={i === 0}
          row={{ label: rangeLabel(w, lastDay(w) + 1), value: dishesPhrase(cookedRecipeIds(w)), onPress: () => confirmRepeat(w), hint: "Pregunta si la repetimos" }}
        />
      ))}
    </Section>
  );
}

function Reminders() {
  const s = useStyles();
  const on = useRemindersEnabled();
  const [busy, setBusy] = useState(false);
  const [perm, setPerm] = useState<ReminderPermission | null>(null);
  const permRef = useRef<ReminderPermission | null>(null);
  // The "apagadas en Ajustes" note comes and goes; ease the rows below it (not on the first read).
  const updatePerm = (p: ReminderPermission) => {
    if (permRef.current === p) return;
    if (permRef.current !== null) softLayout();
    permRef.current = p;
    setPerm(p);
  };

  // Re-check the OS permission on focus back from Ajustes.
  useEffect(() => {
    const check = () => getReminderPermission().then(updatePerm);
    check();
    const sub = RNAppState.addEventListener("change", (st) => {
      if (st === "active") check();
    });
    return () => sub.remove();
  }, []);

  const offInSettings = on === true && perm === "denied";

  const explainDenied = () =>
    Alert.alert(
      "Los avisos están apagados",
      "Para recibir los recordatorios, activá las notificaciones de Qué Como en Ajustes.",
      [
        { text: "Ahora no", style: "cancel" },
        { text: "Abrir Ajustes", onPress: () => Linking.openSettings().catch(warnInDev("no pudimos abrir Ajustes")) },
      ],
    );

  const onChange = async (next: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      if (next) {
        const res = await enableReminders();
        updatePerm(res);
        track("Reminders Toggled", { enabled: res === "granted" });
        setUserProps({ reminders_enabled: res === "granted" });
        if (res === "granted") {
          notifyHaptic("success");
          showToast(REMINDERS_ON);
        }
        else explainDenied();
      } else {
        await disableReminders();
        track("Reminders Toggled", { enabled: false });
        setUserProps({ reminders_enabled: false });
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <View>
      <Switch
        // Remount once the saved preference has loaded so the knob starts in place instead of sliding.
        key={on === null ? "loading" : "ready"}
        checked={!!on && !offInSettings}
        onChange={onChange}
        label="Avisos de la semana"
        description="Como mucho uno por día: compras y descuentos, freezer, qué cocinar y la semana que viene."
      />
      {offInSettings && (
        <View style={s.paddingBottom12Gap4}>
          <T v="bodySm" tone="tomate">
            Las notificaciones de Qué Como están apagadas en Ajustes.
          </T>
          <Button variant="link" label="Abrir Ajustes" onPress={() => Linking.openSettings().catch(warnInDev("no pudimos abrir Ajustes"))} />
        </View>
      )}
    </View>
  );
}

/**
 * «Compartir datos de uso»: the anonymous analytics (docs/ANALITICA.md), on by default. Off, nothing
 * leaves the phone and what was waiting is dropped; the choice survives «Borrar mis datos».
 */
function UsageData() {
  const on = useAnalyticsEnabled();
  return (
    <Switch
      checked={on}
      onChange={setAnalyticsEnabled}
      label="Compartir datos de uso"
      description="Anónimos: uso y errores de la app."
    />
  );
}

function Appearance() {
  const s = useStyles();
  // Loaded by the root layout before first render, so the selection never flips after mount.
  const [pref, setPref] = useState<AppearancePref>(getAppearance);
  return (
    <View style={s.paddingVertical12Gap10}>
      <T weight="medium">Apariencia</T>
      <Segmented<AppearancePref>
        label="Apariencia"
        value={pref}
        options={[
          { id: "light", label: "Claro" },
          { id: "dark", label: "Oscuro" },
          { id: "system", label: "Sistema" },
        ]}
        // Segmented ticks on its own.
        onChange={(v) => {
          setPref(v);
          setAppearance(v);
        }}
      />
    </View>
  );
}

function Credits() {
  const s = useStyles();
  const credits = recipes.filter((r) => r.imageCredit);
  return (
    <Disclosure variant="row" label="Fotos de las recetas" style={s.rowLine}>
      {credits.map((r) => (
        <T key={r.id} v="meta" tone="muted" style={s.paddingVertical4}>
          {r.name}:{" "}
          <T v="meta" tone="muted" accessibilityRole="link" style={s.underline} onPress={() => openInApp(r.imageCredit!.sourceUrl)}>
            {r.imageCredit!.author}
          </T>{" "}
          · {r.imageCredit!.license}
        </T>
      ))}
    </Disclosure>
  );
}

/** __DEV__ only: sample data for screenshots and for trying reminders. */
function Demo() {
  const s = useStyles();
  const app = useAppState();
  return (
    <Section title="Demo (solo desarrollo)">
      <View style={s.demoButtons}>
        <Button variant="secondary" label="Hogar de ejemplo" onPress={() => seedDemo("uno")} />
        <Button variant="secondary" label="Con almuerzos y sobras" onPress={() => seedDemo("dos")} />
        <Button variant="secondary" label="Vaciar" onPress={() => seedDemo("reset")} />
        <Button
          variant="secondary"
          label="Aviso en 5 s"
          onPress={() =>
            scheduleTestReminder(app?.plan ?? null)
              .then(() => showToast("Bloqueá el teléfono o salí de la app: llega en 5 segundos."))
              .catch(() => showToast("No pudimos programar el aviso. ¿Activaste los recordatorios?"))
          }
        />
      </View>
    </Section>
  );
}

const useStyles = makeStyles((c) => ({
  empty: { marginTop: 40, alignItems: "center", gap: 16 },
  emptyText: { gap: 6 },
  section: { marginTop: 32 },
  group: { marginTop: 4, borderTopWidth: 1, borderBottomWidth: 1, borderColor: c.line },
  row: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56, paddingVertical: 8 },
  rowLine: { borderTopWidth: 1, borderTopColor: c.line },
  danger: { marginTop: 24, minHeight: 56, justifyContent: "center", borderTopWidth: 1, borderBottomWidth: 1, borderColor: c.line },
  build: { marginTop: 32, gap: 2 },
  marginTop6: { marginTop: 6 },
  width128Height128: { width: 128, height: 128 },
  marginTop8: { marginTop: 8 },
  paddingBottom12Gap4: { paddingBottom: 12, gap: 4 },
  paddingVertical12Gap10: { paddingVertical: 12, gap: 10 },
  fill: { flex: 1 },
  paddingBottom16: { paddingBottom: 16 },
  paddingVertical4: { paddingVertical: 4 },
  underline: { textDecorationLine: "underline" },
  demoButtons: { paddingVertical: 12, gap: 8, flexDirection: "row", flexWrap: "wrap" },
}));
