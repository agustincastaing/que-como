// Vos › Medios de pago: what the person said they pay with, how
// many promos each one has this week, the caps marked as used, and the way
// to change it (the onboarding step, in edit mode).

import { router } from "expo-router";
import { Plus } from "@/components/ui/icons";
import type { ReactNode } from "react";
import { View } from "react-native";
import { Button, Disclosure, Sheet, T, Tag } from "@/components/ui";
import { type AppState, setState } from "@/lib/app-state";
import { cap1, storeShort, verifiedPhrase } from "@/lib/promos/copy";
import { addDays, dayRange, ISO_DAY, promoDay, weekdayOf } from "@/lib/calendar";
import { showable, runsOn, UNRANKED } from "@/lib/promos/feed-schema";
import { issuerMap, usePromoFeed } from "@/lib/promos/feed";
import { usePromoLocal } from "@/lib/promos/local";
import { matchPromo } from "@/lib/promos/match";
import type { Issuer, PaymentMethod, UserWallet } from "@/lib/promos/types";
import { CARD_LABEL, type CardKey } from "@/lib/promos/wallet";
import { afterSheet } from "@/features/plan/actions";
import { makeStyles, useColors } from "@/theme";
import { EDIT_WALLET } from "./BestDayCard";
import { IssuerMark } from "./IssuerMark";

/** "Galicia, BNA, Mercado Pago" for the Vos row. */
function walletSummary(wallet: UserWallet | null, issuers: ReadonlyMap<string, Issuer>) {
  if (!wallet || wallet.status === "salteado") return "Sin contar";
  if (wallet.status === "sin-tarjetas") return "Sin tarjetas ni billeteras";
  const names = [...new Set(wallet.methods.map((m) => issuers.get(m.issuer)?.name.replace(/^Banco (de (la )?)?/, "") ?? m.issuer))];
  return names.length > 3 ? `${names.slice(0, 3).join(", ")} y ${names.length - 3} más` : names.join(", ");
}

export function useWalletSummary(wallet: UserWallet | null) {
  const { feed } = usePromoFeed();
  return walletSummary(wallet, issuerMap(feed));
}

function cardsPhrase(methods: PaymentMethod[]) {
  return methods
    .map((m) => (m.kind === "credito" && m.network ? `credito:${m.network}` : m.kind) as CardKey)
    // "No sé" is the answer to a question; as a fact about the bank it reads "alguna tarjeta".
    .map((k) => (k === "no-se" ? "Alguna tarjeta" : (CARD_LABEL[k] ?? cap1(k))))
    .join(" · ");
}

export function PaymentMethodsSheet({ open, onClose, app }: { open: boolean; onClose: () => void; app: AppState }) {
  const s = useStyles();
  const { feed } = usePromoFeed();
  const { reported } = usePromoLocal();
  const issuers = issuerMap(feed);
  const wallet = app.wallet;
  const today = promoDay(new Date());
  const week = dayRange(today, 7);
  const live = feed.promos.filter((p) => showable(p, today) && p.benefit.type !== "cuotas" && p.confidence !== "baja" && !reported.includes(p.id) && week.some((d) => runsOn(p, d, weekdayOf(d))));
  const count = (id: string) => new Set(live.filter((p) => matchPromo(p, wallet, issuers).some((m) => m.method.issuer === id || m.via === id)).map((p) => p.id)).size;

  const edit = () => {
    onClose();
    afterSheet(() => router.push(EDIT_WALLET));
  };

  const byIssuer = new Map<string, PaymentMethod[]>();
  for (const m of wallet?.methods ?? []) byIssuer.set(m.issuer, [...(byIssuer.get(m.issuer) ?? []), m]);
  const group = (kind: Issuer["kind"]) => [...byIssuer.entries()].filter(([id]) => (issuers.get(id)?.kind ?? "banco") === kind);
  const banks = group("banco");
  const apps = group("billetera");
  const storeCards = group("tarjeta-de-tienda");

  // Caps marked as used ("Ya usé el tope"), still in their period.
  const used = app.capUsage.filter((u) => u.origin === "agotado").flatMap((u) => {
    const [groupId, who, period] = u.key.split(":");
    const promo = feed.promos.find((p) => p.id === groupId || p.stacking.exclusiveGroup === groupId);
    if (!promo || !stillRunning(period ?? "", today)) return [];
    const by = issuers.get(who)?.name ?? (who === "persona" ? "" : who.split(":")[0]);
    return [{ key: u.key, text: `${promo.title} en ${promo.stores.map(storeShort).join(", ")}${by ? ` · ${by}` : ""}` }];
  });

  const footer = <Button label={wallet?.status === "completo" ? "Agregar o cambiar" : "Elegir mis medios de pago"} icon={wallet?.status === "completo" ? <PlusIcon /> : undefined} onPress={edit} />;

  return (
    <Sheet open={open} onClose={onClose} title="Medios de pago" footer={footer}>
      {/* What this is for leads; the privacy line is the small print under it. */}
      {!wallet || wallet.status === "salteado" ? (
        <T style={s.marginTop4}>Contanos con qué pagás y te decimos qué día te conviene comprar.</T>
      ) : wallet.status === "sin-tarjetas" ? (
        <T style={s.marginTop4}>Nos dijiste que no usás tarjetas ni billeteras. Si cambia, agregalas acá.</T>
      ) : null}
      <T v="meta" tone="muted" style={s.marginTop6}>
        Quedan solo en este teléfono. Nunca pedimos números de tarjeta.
      </T>
      {!wallet || wallet.status !== "completo" ? null : (
        <>
          <Group title="Bancos" rows={banks} issuers={issuers} detail={(ms) => cardsPhrase(ms) + (ms[0].via?.length ? ` · usás ${ms[0].via.map((w) => issuers.get(w)?.name ?? w).join(" y ")}` : "")} count={count} />
          <Group
            title="Billeteras y apps"
            rows={apps}
            issuers={issuers}
            detail={([m]) => {
              const banksWith = wallet.methods.filter((x) => x.via?.includes(m.issuer as never)).map((x) => issuers.get(x.issuer)?.name.replace(/^Banco (de (la )?)?/, "") ?? x.issuer);
              return banksWith.length ? `Con ${[...new Set(banksWith)].join(" y ")}` : "";
            }}
            count={count}
          />
          <Group title="Tarjetas de súper" rows={storeCards} issuers={issuers} detail={() => "Crédito"} count={count} />
        </>
      )}

      {used.length > 0 && (
        <View style={s.marginTop24}>
          <T v="label" tone="muted" accessibilityRole="header">
            Topes que ya usaste
          </T>
          {used.map((u) => (
            <View key={u.key} style={s.row}>
              <T v="bodySm" style={s.fill}>
                {u.text}
              </T>
              <Button variant="link" label="Ya no" accessibilityLabel={`Volver a contar ${u.text}`} onPress={() => setState((st) => ({ capUsage: st.capUsage.filter((x) => x.key !== u.key) }))} />
            </View>
          ))}
        </View>
      )}

      <Disclosure label={`Sobre estas promos · verificadas ${verifiedPhrase(feed.generatedAt)}`} style={s.marginTop16}>
        <T v="meta" tone="faint">
          Salen de las páginas de cada súper y cada banco; solo contamos las que valen comprando online. Las marcas son de sus dueños (MODO es marca registrada de Play Digital S.A.).
        </T>
      </Disclosure>
    </Sheet>
  );
}

function PlusIcon() {
  const c = useColors();
  return <Plus size={18} color={c.onCobalt} />;
}

/** Whether a cap-usage period key ("2026-11", a Monday, "from_to") is still running. */
function stillRunning(period: string, today: string) {
  if (/^\d{4}-\d{2}$/.test(period)) return period >= today.slice(0, 7);
  if (ISO_DAY.test(period)) return addDays(period, 7) > today;
  const end = period.split("_")[1];
  return !!end && end >= today;
}

function Group({ title, rows, issuers, detail, count }: { title: string; rows: [string, PaymentMethod[]][]; issuers: ReadonlyMap<string, Issuer>; detail: (ms: PaymentMethod[]) => string; count: (id: string) => number }) {
  const s = useStyles();
  if (!rows.length) return null;
  return (
    <View style={s.marginTop20}>
      <T v="label" tone="muted" accessibilityRole="header">
        {title}
      </T>
      {rows.map(([id, ms], i) => {
        const issuer = issuers.get(id) ?? { id, name: cap1(id), short: id.slice(0, 2).toUpperCase(), kind: "banco" as const, aliases: [], popularity: UNRANKED };
        const n = count(id);
        const d = detail(ms);
        return (
          <MethodRow key={id} first={i === 0} mark={<IssuerMark issuer={issuer} size={44} />} name={issuer.name} detail={d} promos={n} />
        );
      })}
    </View>
  );
}

function MethodRow({ mark, name, detail, promos, first }: { mark: ReactNode; name: string; detail: string; promos: number; first: boolean }) {
  const s = useStyles();
  return (
    <View style={[s.method, !first && s.line]} accessible accessibilityLabel={`${name}${detail ? `, ${detail}` : ""}. ${promos === 0 ? "Sin promos esta semana" : promos === 1 ? "1 promo esta semana" : `${promos} promos esta semana`}`}>
      {mark}
      <View style={s.fillShrink}>
        <T v="title">{name}</T>
        {!!detail && (
          <T v="bodySm" tone="muted" style={s.marginTop2}>
            {detail}
          </T>
        )}
      </View>
      {promos > 0 ? <Tag tone="ok" label={promos === 1 ? "1 promo" : `${promos} promos`} /> : <Tag tone="quiet" label="Sin promos" />}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  method: { flexDirection: "row", alignItems: "center", gap: 14, minHeight: 72, paddingVertical: 12 },
  line: { borderTopWidth: 1, borderTopColor: c.line },
  row: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 48, borderTopWidth: 1, borderTopColor: c.line },
  marginTop4: { marginTop: 4 },
  marginTop20: { marginTop: 20 },
  marginTop24: { marginTop: 24 },
  marginTop16: { marginTop: 16 },
  marginTop6: { marginTop: 6 },
  fill: { flex: 1 },
  fillShrink: { flex: 1, minWidth: 0 },
  marginTop2: { marginTop: 2 },
}));
