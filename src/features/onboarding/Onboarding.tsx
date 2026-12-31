// "Contanos de tu casa": one question per screen. Steps live in local state;
// `?paso=<id>` picks the first one and `?editar=1` opens a single step from Vos
// or the week, with "Guardar" instead of the flow. The questions are in
// step-defs.tsx and what finishing or saving does is in commit.ts. On the first run the
// table stays on screen behind them (OnboardingTable.tsx) and every answer changes it.

import { router, useLocalSearchParams, usePreventRemove } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AccessibilityInfo, Alert, type HostInstance, Keyboard, KeyboardAvoidingView, Platform, type ScrollViewInstance, TextInput, useWindowDimensions, View } from "react-native";
import Animated, { type ExitAnimationsValues, FadeInDown, FadeInLeft, FadeInRight, ReduceMotion, type SharedValue, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Doodle, notifyHaptic, T, tapHaptic, useShake } from "@/components/ui";
import { afterSheet } from "@/features/plan/actions";
import { offerStart, type StartOffer } from "@/features/promos/start";
import { StartSheet } from "@/features/promos/StartSheet";
import { handTable, type Placed, takeTable, useCamera } from "@/features/table/camera";
import { nextPreview } from "@/features/table/week-preview";
import { track } from "@/lib/analytics";
import { getState } from "@/lib/app-state";
import { estimateFor, mealsPhrase } from "@/lib/derive";
import { addDays, dayDate, daysBetween, isoDay, promoDay, todayIso } from "@/lib/calendar";
import { formatArs } from "@/lib/format";
import { getPromoFeed, issuerMap } from "@/lib/promos/feed";
import { walletFromPicks } from "@/lib/promos/wallet";
import { clearToasts, showToast } from "@/lib/ui-store";
import { EASE_OUT_EXPO, makeStyles } from "@/theme";
import { noteOnboardingStep, stepAnswer } from "./analytics";
import { footerHeight, headerHeight, OnboardingFooter, OnboardingHeader } from "./chrome";
import { commitOnboarding, saveEditedStep } from "./commit";
import { budgetMovedTo, type Draft, draftFromProfile, draftStart, finalProfile, loadDraft, perWeek, planFor, saveDraft, savedWalletPicks, takePrimedDraft, waitsForNextWeek, withWeek } from "./draft";
import { OnboardingTable, tableRadius, tableRoom, useWeekPreview } from "./OnboardingTable";
import { fieldOffset } from "./reveal";
import { ALIASES, STEP_COMPONENTS, STEPS } from "./step-defs";
import { WELCOME_TABLE } from "./welcome-dishes";
import { useLaAnonimaReach } from "@/lib/use-la-anonima";

type Params = { paso?: string; editar?: string };

/** The saved profile as a draft, for editing one step; null before onboarding finished. */
function savedProfileDraft(): Draft | null {
  const s = getState();
  // The store in use: "Cambiar de súper" in Compras changes it without touching the profile.
  return s.profile ? { ...draftFromProfile(s.profile, Object.keys(s.tweaks.pantry), s.plan?.seed ?? 1, savedWalletPicks()), store: s.store } : null;
}

export function Onboarding() {
  const params = useLocalSearchParams<Params>();
  // Editing needs a saved profile to edit. Without one (a fresh install, or after "Borrar mis datos")
  // an edit link is a first run: saving a single step there would build a week that never asked about allergies.
  const editing = params.editar === "1" && !!getState().profile;
  // A link can arrive while this screen is already open (a notification, quecomo://empezar?…).
  // Editing one step is a session on the saved profile, so a new edit link starts a new one;
  // the first run is one session whatever the step, so its draft survives a jump between steps.
  const session = editing ? `editar:${params.paso ?? ""}` : "flujo";
  // Editing from Vos starts from the saved profile; the first run resumes the saved draft (async).
  const [loaded, setLoaded] = useState<{ session: string; draft: Draft | null }>(() => ({ session, draft: editing ? savedProfileDraft() : takePrimedDraft() }));
  // Where the welcome left the table: the first question picks it up from there.
  const [placed] = useState(() => (editing ? null : takeTable()));
  if (loaded.session !== session) setLoaded({ session, draft: editing ? savedProfileDraft() : null });
  const draft = loaded.session === session ? loaded.draft : null;
  useEffect(() => {
    if (draft) return;
    let cancelled = false;
    loadDraft().then((d) => {
      if (!cancelled) setLoaded((l) => (l.session === session ? { session, draft: d } : l));
    });
    return () => {
      cancelled = true;
    };
  }, [draft, session]);

  if (!draft) return <OnboardingSkeleton />;
  // A new session remounts the flow: fresh draft, "changed?" baseline and step.
  return <OnboardingFlow key={session} initial={draft} editing={editing} paso={params.paso} placed={placed} />;
}

/** The saved draft reads in a frame or two: a skeleton would only flash, so hold the plain ground while the screen pushes in. */
function OnboardingSkeleton() {
  const s = useStyles();
  return <View style={s.root} accessibilityState={{ busy: true }} accessibilityLabel="Cargando" />;
}

function OnboardingFlow({ initial, editing, paso, placed }: { initial: Draft; editing: boolean; paso?: string; placed: Placed | null }) {
  const s = useStyles();
  const { width, height, fontScale } = useWindowDimensions();
  const insets = useSafeAreaInsets();

  const [draft, setDraft] = useState<Draft>(initial);
  /** The answers as typed (finishing re-fits them to today: withWeek). */
  const current = draft;
  const [original] = useState(() => JSON.stringify(initial));
  const [tried, setTried] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // Set right before leaving the screen on purpose, so back-prevention steps aside.
  const [leaving, setLeaving] = useState(false);

  // A toast from the previous screen ("Guardamos el cambio") would sit on top of the footer button.
  useEffect(() => {
    clearToasts();
  }, []);

  const steps = STEPS.filter((st) => editing || !st.editOnly);
  // In the first run a link (quecomo://empezar?paso=super) can't skip the allergies: it opens at most there.
  const firstRunMax = steps.findIndex((st) => st.id === "alergias");
  const stepFor = (p: string | undefined) => {
    const requested = ALIASES[p ?? ""] ?? p ?? "";
    const at = Math.max(0, steps.findIndex((st) => st.id === requested));
    return editing || firstRunMax < 0 ? at : Math.min(at, firstRunMax);
  };
  // Without a link, the first run goes on from the step it was left at (the person already went through the ones before).
  const [index, setIndex] = useState(() => {
    const left = !editing && !paso && initial.at ? steps.findIndex((st) => st.id === initial.at) : -1;
    return left >= 0 ? left : stepFor(paso);
  });
  const [direction, setDirection] = useState(1);
  // The first step arrives with the screen's own push: only later steps animate in.
  const [moved, setMoved] = useState(false);
  // A link to another step while the first run is open jumps there and keeps the answers so far.
  // Only a change in `paso` moves it: re-renders with the same link never undo the person's own steps.
  const [linkedPaso, setLinkedPaso] = useState(paso);
  // When the flow last moved a step (go), and its promo day: the payment step's counter and the store
  // step count "esta semana" from this one day, a primitive in props the React Compiler can't freeze apart.
  const [now, setNow] = useState(() => Date.now());
  const today = promoDay(new Date(now));
  // Which way the step on screen leaves (-1 left, 1 right, 0 not at all): read on the UI thread when it
  // unmounts, so it must be set before the re-render that swaps the step, not derived from it.
  const exitDir = useSharedValue(0);
  if (paso !== linkedPaso) {
    setLinkedPaso(paso);
    const to = stepFor(paso);
    if (to !== index) {
      setDirection(to > index ? 1 : -1);
      exitDir.set(to > index ? -1 : 1);
      setMoved(true);
      setIndex(to);
      setTried(false);
      if (!editing) setDraft((d) => ({ ...d, at: steps[to]?.id }));
    }
  }
  const step = steps[index];

  // The funnel (first run only): each step shown, and how long the person spent on it.
  const shownAt = useRef(0);
  useEffect(() => {
    shownAt.current = Date.now();
    if (editing) return;
    noteOnboardingStep();
    track("Onboarding Step Viewed", { step: step.id, index, total: steps.length });
  }, [editing, step.id, index, steps.length]);
  const trackBack = () => {
    if (!editing && index > 0) track("Onboarding Step Back", { step: step.id, index });
  };

  const autosave = useDraftAutosave(draft, editing);

  // --- The table (first run only): it takes what the question leaves, and gets out of the keyboard's way.
  const typing = useKeyboardUp(!editing);
  const top = headerHeight(insets.top);
  const room = editing ? 0 : tableRoom(step.id, height - top - footerHeight(insets.bottom), fontScale);
  const hasTable = room > 0;
  const radius = tableRadius(step.id, room);
  const camera = useCamera(
    { x: width / 2, y: typing || !hasTable ? -radius - 80 : top + room / 2, r: Math.max(radius, 1), hub: step.id === "hogar" ? 0.36 : radius < 84 ? 0.46 : 0.41, spin: step.id === "hogar" ? 0 : 0.05 },
    placed,
    hasTable && !typing,
  );
  const preview = useWeekPreview(draft, !editing && step.id !== "hogar");
  const roomStyle = useTableRoom(room, typing);

  const set = useCallback((patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch })), []);


  const go = (to: number) => {
    exitDir.set(to > index ? -1 : 1);
    setNow(Date.now());
    setDirection(to > index ? 1 : -1);
    setMoved(true);
    setIndex(to);
    setTried(false);
    if (!editing) setDraft((d) => ({ ...d, at: steps[to]?.id }));
  };

  const dirty = JSON.stringify(draft) !== original;

  // Back on step > 0 (Android back, iOS swipe) goes to the previous question instead of leaving.
  // While editing with unsaved changes, it asks before throwing them away.
  const preventLeave = !leaving && (editing ? dirty : index > 0);
  const disablePrevention = usePreventRemove(preventLeave, ({ repeat }) => {
    if (!editing) {
      trackBack();
      go(index - 1);
      return;
    }
    Alert.alert("¿Descartar el cambio?", undefined, [
      { text: "Seguir editando", style: "cancel" },
      {
        text: "Descartar",
        style: "destructive",
        onPress: () => {
          setLeaving(true);
          repeat();
        },
      },
    ]);
  });

  /** Leave the onboarding on purpose (finish, save): drop the back-prevention first. */
  const leave = (navigate: () => void) => {
    exitDir.set(0);
    setLeaving(true);
    disablePrevention();
    navigate();
  };

  const exit = (fallback: "/" | "/vos") => {
    if (router.canGoBack()) router.back();
    else router.replace(fallback);
  };

  const back = () => {
    if (editing || index === 0) exitDir.set(0); // the whole screen goes, not a step
    if (editing) return exit("/vos"); // the prevention asks first when there are changes
    if (index === 0) return exit("/");
    trackBack();
    go(index - 1);
  };

  const issuerList = () => [...issuerMap(getPromoFeed().feed).values()];

  // "¿Cuándo arrancamos?": offered once, when the best day to shop is a few days away.
  const [startOffer, setStartOffer] = useState<StartOffer | null>(null);
  const [startAsked, setStartAsked] = useState(false);

  const finish = () => {
    // Finished on another day than it was started (the app left open overnight): the run moves to a week that hasn't gone by.
    const draft = withWeek(current);
    // The days on the row are the person's: the offer only starts later inside them (and keeps their last day).
    const first = isoDay(draftStart(draft));
    const last = addDays(first, draft.days - 1);
    if (!startAsked && first === todayIso()) {
      setStartAsked(true);
      const pantry = getState().tweaks.pantry;
      /** The offer for the week from `from` to the last day picked: what it would buy, and what it saves. */
      const offerFrom = (from: string) =>
        offerStart("onboarding", (issuers) => {
          const days = daysBetween(from, last) + 1;
          const profile = finalProfile({ ...draft, days, weekDays: perWeek(draft) });
          const plan = planFor(profile, draft.seed, { startDate: dayDate(from), pantry });
          return { wallet: walletFromPicks(draft.wallet, [...issuers.values()]), store: profile.store, estimate: estimateFor(plan, pantry) };
        });
      const offer = offerFrom(first);
      const later = offer ? isoDay(offer.suggestion.start) : null;
      // Never a week cut to almost nothing: at least half the days picked (and three when there were more).
      const left = later ? daysBetween(later, last) + 1 : 0;
      if (offer && later && later > first && left >= Math.max(Math.ceil(draft.days / 2), Math.min(3, draft.days))) {
        // Starting later buys fewer days: the promo's saving is worked out on that shorter week (and must still hold).
        const shorter = offerFrom(later);
        if (shorter && isoDay(shorter.suggestion.start) === later) {
          setStartOffer({ ...offer, suggestion: { ...offer.suggestion, best: shorter.suggestion.best } });
          return;
        }
      }
    }
    finishWith(null);
  };

  const finishWith = (start: Date | null) => {
    // No late autosave may bring back the draft commitOnboarding clears.
    autosave.stop();
    const final = withWeek(current);
    // The week on the table, with the last answer in it: what the person saw is what they get (unless it starts later).
    commitOnboarding(final, start, issuerList(), nextPreview(preview, final).plan);
    if (hasTable) handTable(camera);
    leave(() => router.replace("/armando"));
  };

  const save = () => {
    const moved = budgetMovedTo(step.id, draft, getState().profile);
    const nextWeek = waitsForNextWeek(step.id, draft);
    const replanned = saveEditedStep(step.id, draft, issuerList());
    // A budget fitted to the new scale is said out loud: the person didn't set it.
    const budgetNote = moved !== null ? ` Ajustamos el presupuesto a ${formatArs(moved)}.` : "";
    if (replanned) showToast(`Guardamos el cambio y rearmamos tu semana.${budgetNote}`, { label: "Deshacer", onClick: replanned.undo });
    else showToast(`Guardamos el cambio.${nextWeek ? " Va desde la semana que viene." : ""}${budgetNote}`);
    leave(() => exit("/vos"));
  };

  const blockedReason = step.blocked?.(draft, editing) ?? null;
  // Asked here, as state, so a «no» that arrives after the postal code was typed holds «Continuar» back too.
  const laAnonima = useLaAnonimaReach(draft.postalCode, step.id === "super" && draft.store === "laanonima");
  const validation = step.validate?.(draft, { laAnonima }) ?? null;
  const none = step.noneLabel?.(draft) ?? null;
  const isLast = index === steps.length - 1;

  const primaryLabel = editing ? "Guardar" : isLast ? "Armar mi semana" : (none ?? "Continuar");
  const disabled = !!blockedReason || (editing && !dirty);

  const { style: shakeStyle, shake } = useShake();

  // «Continuar» turns off with its reason under it (taps never reach `next`): the funnel counts the block when it shows.
  useEffect(() => {
    if (!editing && blockedReason) track("Onboarding Blocked", { step: step.id, reason: step.id === "dias" ? "no_meal" : "no_recipes" });
  }, [editing, blockedReason, step.id]);

  const scrollRef = useRef<ScrollViewInstance>(null);
  // What's visible and how tall the step is: a scroll never goes past the end (a blank screen).
  const sizes = useRef({ view: 0, content: 0 });
  const revealTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(revealTimer.current), []);
  /** Brings the focused field (search, postal code) to the top of what's visible, with its first results under it. */
  const reveal = useCallback(() => {
    // After the results and the scroll area's new height (the keyboard's) have been laid out. Never after the screen is gone.
    clearTimeout(revealTimer.current);
    revealTimer.current = setTimeout(() => {
      const scroll = scrollRef.current;
      const content = scroll?.getInnerViewRef();
      const field = TextInput.State.currentlyFocusedInput();
      if (!scroll || !content || !field) return;
      field.measureLayout(
        content,
        (_x, y) => scroll.scrollTo({ y: fieldOffset(y, sizes.current.view, sizes.current.content), animated: true }),
        () => {}, // the focused field is somewhere else (not in this step)
      );
    }, 120);
  }, []);

  const next = () => {
    if (disabled || leaving) return;
    if (validation) {
      // "No": the button shakes its head and the hand feels a warning; the reason shows under the field.
      shake();
      notifyHaptic("warning");
      setTried(true);
      setAttempt((a) => a + 1);
      // The step focuses its field; with no keyboard coming up (a hardware one, or it was already up) nothing else
      // would scroll it, and with eight stores the reason under it sat behind the button.
      const noStore = step.id === "super" && !draft.storeTouched;
      // Nothing to focus there: what's missing is over the stores.
      if (noStore) {
        scrollRef.current?.scrollTo({ y: 0, animated: true });
        // iOS reads neither the alert nor the live region, and no field takes the focus: it's said.
        AccessibilityInfo.announceForAccessibility(validation);
      } else reveal();
      if (!editing) track("Onboarding Blocked", { step: step.id, reason: noStore ? "no_store" : "invalid" });
      return;
    }
    tapHaptic();
    if (editing) return save();
    track("Onboarding Step Completed", { step: step.id, index, skipped: none !== null, duration_ms: Date.now() - shownAt.current, ...stepAnswer(step.id, draft) });
    if (isLast) return finish();
    go(index + 1);
  };

  const questionRef = useQuestionFocus(index);

  // KeyboardAvoidingView shrinks the scroll area only once the keyboard is up, so the focused field may be
  // covered until we scroll again against the new height.
  useEffect(() => {
    const sub = Keyboard.addListener("keyboardDidShow", reveal);
    return () => sub.remove();
  }, [reveal]);

  // Shrinks, then goes, on short screens: the control matters more than the drawing.
  const doodleSize = hasTable || height < 580 ? 0 : height < 740 ? 56 : 72;

  const Content = STEP_COMPONENTS[step.id];
  // Under the table only the question changes, so it comes up from below; without one the whole page slides.
  const [first] = useState(step.id);
  const slide = hasTable ? FadeInDown : direction > 0 ? FadeInRight : FadeInLeft;
  const entering = moved || (hasTable && placed && step.id === first) ? slide.delay(STEP_GAP_MS).duration(280).easing(EASE_OUT_EXPO).reduceMotion(ReduceMotion.System) : undefined;

  return (
    <KeyboardAvoidingView style={s.root} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <OnboardingHeader editing={editing} title={step.name} index={index} total={steps.length} onBack={back} />

      <Animated.View style={roomStyle} />

      {/* The step that leaves fades and slides out the other way (out of the layout, under the new one). */}
      <Animated.ScrollView
        key={step.id}
        ref={scrollRef}
        exiting={stepExit(exitDir, hasTable ? 0 : EXIT_DX)}
        onLayout={(e) => {
          sizes.current.view = e.nativeEvent.layout.height;
        }}
        onContentSizeChange={(_w, h) => {
          sizes.current.content = h;
        }}
        style={s.fill}
        contentContainerStyle={[s.scroll, hasTable && s.scrollTight]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        showsVerticalScrollIndicator={false}
      >
        <Animated.View entering={entering} style={s.flexGrow1}>
          {doodleSize > 0 && (
            <View style={s.marginLeftNeg8MarginBottom12}>
              <Doodle name={step.doodle} size={doodleSize} draw />
            </View>
          )}
          {/* The question is the screen's heading; focus moves here after each step change. */}
          <View ref={questionRef} accessible accessibilityRole="header" accessibilityLabel={step.question(draft)}>
            <T v="question" style={s.maxWidth520}>
              {step.question(draft)}
            </T>
          </View>
          {!!step.helper?.(draft, editing) && (
            <T tone="muted" style={s.marginTop8MaxWidth340}>
              {step.helper(draft, editing)}
            </T>
          )}
          {/* A short control floats in the upper-middle (centred, lifted by the bottom padding); a long list starts under the question. */}
          <View style={hasTable ? s.tight : step.align === "center" ? [s.center, { paddingBottom: height * 0.12 }] : s.top}>
            <Content d={draft} set={set} error={tried ? validation : null} attempt={attempt} reveal={reveal} table={hasTable} editing={editing} today={today} now={now} />
          </View>
        </Animated.View>
      </Animated.ScrollView>

      {!editing && <OnboardingTable step={step.id} draft={draft} preview={preview} camera={camera} r={Math.max(radius, 1)} left={placed ? WELCOME_TABLE : null} />}

      <OnboardingFooter note={step.footerNote?.(draft, today, now)} label={primaryLabel} onPress={next} disabled={disabled} blockedReason={blockedReason} unchanged={editing && !dirty} shakeStyle={shakeStyle} />
      <StartSheet
        suggestion={startOffer?.suggestion ?? null}
        mealsFrom={(from) => mealsPhrase({ meals: draft.meals, days: daysBetween(from, addDays(isoDay(draftStart(draft)), draft.days - 1)) + 1 })}
        issuers={startOffer?.issuers ?? new Map()}
        onConfirm={(start) => {
          setStartOffer(null);
          // The page sheet slides away first: navigating under it gets dropped on iOS.
          afterSheet(() => finishWith(start));
        }}
        onClose={() => setStartOffer(null)}
      />
    </KeyboardAvoidingView>
  );
}

/** The keyboard is coming up or on screen (first run only: the table steps aside for it). */
function useKeyboardUp(on: boolean) {
  const [up, setUp] = useState(false);
  useEffect(() => {
    if (!on) return;
    const ios = Platform.OS === "ios";
    const show = Keyboard.addListener(ios ? "keyboardWillShow" : "keyboardDidShow", () => setUp(true));
    const hide = Keyboard.addListener(ios ? "keyboardWillHide" : "keyboardDidHide", () => setUp(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, [on]);
  return up;
}

/** The space over the question: set with the step, eased when the keyboard takes it or gives it back. */
function useTableRoom(room: number, typing: boolean) {
  const h = useSharedValue(room);
  const was = useRef(typing);
  useEffect(() => {
    const to = typing ? 0 : room;
    const eased = was.current !== typing;
    was.current = typing;
    h.set(eased ? withTiming(to, { duration: 240, easing: EASE_OUT_EXPO, reduceMotion: ReduceMotion.System }) : to);
  }, [room, typing, h]);
  return useAnimatedStyle(() => ({ height: h.get() }));
}

const EXIT_MS = 160;
const EXIT_DX = 24;

/** The new step waits for most of the old one's exit (160 ms): two questions on top of each other read as a glitch. */
const STEP_GAP_MS = 120;

/**
 * The outgoing step's exit: a short fade with a 24px slide opposite to the new step's entrance (DESIGN.md:
 * back reverses direction). Without a step change (the screen closing) it goes at once.
 */
function stepExit(dir: SharedValue<number>, dx: number) {
  return (_: ExitAnimationsValues) => {
    "worklet"; // a layout animation runs on the UI thread
    const d = dir.get();
    const config = { duration: d === 0 ? 0 : EXIT_MS, easing: EASE_OUT_EXPO, reduceMotion: ReduceMotion.System };
    return {
      initialValues: { opacity: 1, transform: [{ translateX: 0 }] },
      animations: { opacity: withTiming(0, config), transform: [{ translateX: withTiming(d * dx, config) }] },
    };
  };
}

/**
 * Draft persistence (first run only): coalesce slider drags into one write, flush on the way out.
 * `stop` when the flow finishes: the draft is gone, and no late write may bring it back.
 */
function useDraftAutosave(draft: Draft, editing: boolean) {
  const pending = useRef<Draft | null>(null);
  const finished = useRef(false);
  useEffect(() => {
    if (editing) return;
    pending.current = draft;
    const t = setTimeout(() => {
      if (!finished.current) saveDraft(draft);
      pending.current = null;
    }, 250);
    return () => clearTimeout(t);
  }, [draft, editing]);
  useEffect(
    () => () => {
      if (pending.current && !finished.current) saveDraft(pending.current);
    },
    [],
  );
  return useMemo(
    () => ({
      stop: () => {
        finished.current = true;
        pending.current = null;
      },
    }),
    [],
  );
}

/** After a step change, VoiceOver/TalkBack land on the new question (the ref's view). */
function useQuestionFocus(index: number) {
  const questionRef = useRef<HostInstance>(null);
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    const t = setTimeout(() => {
      // Not in react-native-web (the browser preview).
      if (questionRef.current && Platform.OS !== "web") AccessibilityInfo.sendAccessibilityEvent(questionRef.current, "focus");
    }, 350);
    return () => clearTimeout(t);
  }, [index]);
  return questionRef;
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.enamel },
  scroll: { flexGrow: 1, paddingHorizontal: 24, paddingTop: 16, width: "100%", maxWidth: 560, alignSelf: "center" },
  scrollTight: { paddingTop: 4 },
  tight: { paddingTop: 18, paddingBottom: 20 },
  center: { flexGrow: 1, justifyContent: "center", paddingTop: 24 },
  top: { paddingTop: 32, paddingBottom: 32 },
  fill: { flex: 1 },
  flexGrow1: { flexGrow: 1 },
  marginLeftNeg8MarginBottom12: { marginLeft: -8, marginBottom: 12 },
  maxWidth520: { maxWidth: 520 },
  marginTop8MaxWidth340: { marginTop: 8, maxWidth: 340 },
}));
