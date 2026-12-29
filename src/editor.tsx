import { useState } from "react";
import { Keyboard, KeyboardAvoidingView, Modal, Pressable, ScrollView, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { SafeAreaView } from "react-native-safe-area-context";
import { today, transactionStamp } from "./format.ts";
import { currency, entry, recurring, karat, transaction, type Entry, type EntryRecord } from "./ledger.ts";
import { Button, Choices, color, Field, ui } from "./ui.tsx";

export type EditRequest = {
  kind: Entry["kind"] | "settle";
  record?: EntryRecord;
  paymentId?: string;
  draft?: Entry;
  scratch?: Partial<import("./ledger.ts").Transaction>;
  account?: string;
  denomination?: (typeof currency.options)[number];
};

const titles: Record<EditRequest["kind"], string> = {
  recurring: "Recurring payment", transaction: "Transaction", balance: "Cash count", pendingIncome: "Expected income",
  settle: "Record payment", gold: "Gold lot", quote: "Gold quote", exchangeQuote: "Exchange quote",
};

const number = (text: string) => text.trim() ? Number(text.trim().replace(",", ".")) : NaN;

function Selector<T extends string>({ label, value, options, choose, add }: {
  label: string; value: string; options: readonly T[]; choose: (value: T) => void; add?: () => void;
}) {
  const [open, setOpen] = useState(false);
  return <View style={{ gap: 5 }}>
    <Text style={ui.label}>{label}</Text>
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }}
      onPress={() => { Keyboard.dismiss(); setOpen(!open); }} style={[ui.field, ui.between]}>
      <Text style={[ui.body, ui.fill]}>{value || "Choose account"}</Text>
      <Ionicons name={open ? "chevron-up" : "chevron-down"} color={color.green} size={19} />
    </Pressable>
    {open && <View style={{ backgroundColor: color.paper, borderRadius: 12, paddingHorizontal: 12 }}>
      {options.map(item => <Pressable key={item} accessibilityRole="button" accessibilityState={{ selected: item === value }}
        style={[ui.between, ui.divider, { minHeight: 46 }]} onPress={() => { choose(item); setOpen(false); }}>
        <Text style={[ui.body, ui.fill]}>{item}</Text>
        {item === value && <Ionicons name="checkmark" size={20} color={color.green} />}
      </Pressable>)}
      {add && <Button label="+ New account" variant="secondary" onPress={add} />}
    </View>}
  </View>;
}

export function Editor({ records, request, saving, close, save, remove, saveLabel }: {
  records: EntryRecord[];
  request: EditRequest; saving: boolean; saveLabel?: string; close: () => void; save: (value: Entry, id?: string) => Promise<void>;
  remove: (id: string) => void;
}) {
  const { kind, record } = request;
  const existing = record?.entry ?? request.draft;
  const scratch = request.scratch;
  const [description, setDescription] = useState(existing && "description" in existing ? existing.description : scratch?.description ?? "");
  const [account, setAccount] = useState(existing && "account" in existing ? existing.account ?? "" : scratch?.account ?? request.account ?? "");
  const accounts = [...new Set(records.flatMap(({ entry }) => "account" in entry && entry.account ? [entry.account] : []))].sort();
  const [custom, setCustom] = useState(!accounts.length || (!!account && !accounts.includes(account)));
  const [denomination, setDenomination] = useState(existing && "currency" in existing ? existing.currency : scratch?.currency ?? request.denomination ?? (kind === "transaction" ? "SYP" : "USD"));
  const [date, setDate] = useState(existing && "date" in existing ? existing.date : existing?.kind === "gold" ? existing.recordedOn : scratch?.date ?? today());
  const [amount, setAmount] = useState(existing && "amount" in existing ? String(existing.amount) : String(scratch?.amount ?? ""));
  const [category, setCategory] = useState(existing?.kind === "transaction" ? existing.category : scratch?.category ?? "Expense");
  const [basis, setBasis] = useState<"exact" | "approximate" | "posted">(existing?.kind === "transaction" ? existing.dateBasis ?? "exact" : "exact");
  const [estimated, setEstimated] = useState((existing?.kind === "transaction" || existing?.kind === "recurring") && existing.amountEstimated ? "Estimated" : "Exact");
  const [note, setNote] = useState(existing && "note" in existing ? existing.note ?? "" : "");
  const [details, setDetails] = useState(!!existing || !!scratch || !!note);
  const [time, setTime] = useState(existing?.kind === "transaction" ? existing.time ?? "" : scratch?.time ?? "");
  const autoTime = basis === "exact" && !record && !scratch && date === today();
  const [dateChanged, setDateChanged] = useState(!!scratch);
  const plan = existing?.kind === "recurring" ? existing : undefined;
  const [interval, setInterval] = useState(plan?.interval ?? "Monthly");
  const [lastPaid, setLastPaid] = useState(plan?.lastPaid ?? "");
  const [nextDue, setNextDue] = useState(plan?.nextDue ?? "");
  const [period, setPeriod] = useState(existing?.kind === "pendingIncome" ? existing.period : "");
  const [purity, setPurity] = useState(existing && "karat" in existing ? existing.karat : "21K");
  const [grams, setGrams] = useState(existing?.kind === "gold" ? String(existing.grams) : "");
  const [purchased, setPurchased] = useState(existing?.kind === "gold" ? existing.purchasedOn ?? "" : "");
  const [cost, setCost] = useState(existing?.kind === "gold" && existing.costUsd !== null ? String(existing.costUsd) : "");
  const [approximate, setApproximate] = useState(existing?.kind === "gold" && existing.approximate ? "Approximate" : "Exact");
  const [perGram, setPerGram] = useState(existing?.kind === "quote" ? String(existing.usdPerGram) : "");
  const [source, setSource] = useState(existing?.kind === "quote" ? existing.source ?? "" : "");
  const [buy, setBuy] = useState(existing?.kind === "exchangeQuote" ? String(existing.buy) : "");
  const [sell, setSell] = useState(existing?.kind === "exchangeQuote" ? String(existing.sell) : "");
  const [error, setError] = useState("");

  async function submit() {
    let data: unknown;
    switch (kind) {
      case "transaction": {
        const entered = number(amount);
        let signed = entered;
        if (existing?.kind !== "transaction" || entered !== existing.amount || category !== existing.category) {
          if (category === "Expense") signed = -Math.abs(entered);
          if (category === "Income") signed = Math.abs(entered);
        }
        if (dateChanged && !date && basis !== "posted") { setError("Enter a date (YYYY-MM-DD)."); return; }
        const stamp = transactionStamp(!existing && !dateChanged && basis === "exact" ? "" : date,
          basis === "exact", !!record || !!scratch, time);
        data = { kind, description, account, ...stamp, currency: denomination, category, note,
          amount: signed,
          dateBasis: basis === "exact" ? undefined : basis, amountEstimated: estimated === "Estimated" ? true : undefined };
        break;
      }
      case "settle":
        if (existing?.kind !== "pendingIncome") return;
        data = { kind: "transaction", category: "Income", description: existing.description,
          time: transactionStamp(date, true, false, "").time,
          account, date, currency: denomination, amount: existing.amount, note: existing.note };
        break;
      case "balance": data = { kind, account, date, currency: denomination, amount: number(amount), note }; break;
      case "recurring":
        data = { kind, description, amount: number(amount), currency: denomination, interval, note,
          account: account.trim() || undefined, amountEstimated: estimated === "Estimated" ? true : undefined,
          lastPaid: lastPaid || undefined, nextDue: nextDue || undefined,
          anchorDay: nextDue === plan?.nextDue && interval === plan.interval ? plan.anchorDay : undefined };
        break;
      case "pendingIncome": data = { kind, period, description, currency: denomination, amount: number(amount), note }; break;
      case "gold": data = { kind, description, karat: purity, grams: number(grams), recordedOn: date,
        purchasedOn: purchased.trim() || null, costUsd: cost.trim() ? number(cost) : null, approximate: approximate === "Approximate", note }; break;
      case "quote": data = { kind, date, karat: purity, usdPerGram: number(perGram), source: source.trim() || undefined, note }; break;
      case "exchangeQuote": data = { kind, date, buy: number(buy), sell: number(sell) }; break;
    }
    const parsed = entry.safeParse(data);
    if (!parsed.success) {
      const field = String(parsed.error.issues[0]?.path[0] ?? "entry");
      const label = { amount: "amount", time: "time (HH:mm)", date: "date (YYYY-MM-DD)", recordedOn: "recorded date (YYYY-MM-DD)",
        purchasedOn: "purchase date (YYYY-MM-DD)", costUsd: "cost in USD", usdPerGram: "USD per gram",
        buy: "rate when selling USD", sell: "rate when buying USD" } as Record<string, string>;
      setError(`Check the ${label[field] ?? field}.`);
      return;
    }
    setError("");
    try { await save(parsed.data, record?.id); }
    catch { setError("The entry couldn’t be saved. Try again."); }
  }

  const hasAccount = kind === "transaction" || kind === "balance" || kind === "settle";
  const hasDescription = kind === "transaction" || kind === "gold" || kind === "pendingIncome" || kind === "recurring";
  const hasAmount = kind === "transaction" || kind === "balance" || kind === "pendingIncome" || kind === "recurring";
  return <Modal animationType="slide" onRequestClose={saving ? undefined : close}>
    <SafeAreaView style={{ flex: 1, backgroundColor: color.background }}>
      <KeyboardAvoidingView style={ui.fill} behavior="height">
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, gap: 12 }}>
          <View style={ui.between}><Text accessibilityRole="header" style={ui.title}>{titles[kind]}</Text>
            <Button label="Cancel" variant="secondary" disabled={saving} onPress={close} /></View>
          {hasDescription && <Field label="Description" value={description} onChangeText={setDescription} maxLength={180} />}
          {kind === "recurring" && <>
            <Choices label="Repeat every" values={recurring.shape.interval.options} value={interval} onChange={setInterval} />
            <Field label="Account (optional)" value={account} onChangeText={setAccount} maxLength={180} />
            <Field label="Last paid (optional)" value={lastPaid} onChangeText={setLastPaid} placeholder="YYYY-MM-DD" maxLength={10} />
            <Field label="Next due (optional)" value={nextDue} onChangeText={setNextDue} placeholder="YYYY-MM-DD" maxLength={10} />
            <Choices label="Amount certainty" values={["Exact", "Estimated"]} value={estimated} onChange={setEstimated} />
          </>}
          {kind === "pendingIncome" && <Field label="Pay period" value={period} onChangeText={setPeriod} maxLength={180} />}
          {hasAccount && (custom ? <View style={{ gap: 5 }}>
            <Field label="Account name" value={account} onChangeText={setAccount} maxLength={180} />
            {!!accounts.length && <Button label="Choose existing account" variant="secondary"
              onPress={() => { setCustom(false); setAccount(""); }} />}
          </View> : <Selector label="Account" value={account} options={accounts} choose={setAccount}
            add={() => { setCustom(true); setAccount(""); }} />)}
          {hasAmount && <Choices label="Currency" values={currency.options} value={denomination} onChange={setDenomination}
            display={item => item === "SYP_OLD" ? "Old SYP" : item} />}
          {hasAmount && <Field label="Amount" keyboardType="numeric" value={amount} onChangeText={setAmount} />}
          {kind !== "recurring" && kind !== "pendingIncome" && kind !== "transaction" && <Field label={kind === "gold" ? "Recorded date" : kind === "settle" ? "Date received" : "Date"}
            placeholder="YYYY-MM-DD" value={date} onChangeText={setDate} maxLength={10} />}
          {kind === "transaction" && <>
            {request.paymentId ? <Text style={ui.muted}>Saving posts this expense and advances the schedule one cycle.</Text> :
            <Selector label="Category" options={transaction.shape.category.options} value={category} choose={setCategory} />}
            <Pressable accessibilityRole="button" accessibilityState={{ expanded: details }} style={[ui.between, { minHeight: 44 }]}
              onPress={() => setDetails(!details)}>
              <Text style={[ui.label, { color: color.green }]}>{details ? "Fewer details" : "More details"}</Text>
              <Text style={ui.muted}>{autoTime && !time ? "Today · Auto time" : date}</Text>
              <Ionicons name={details ? "chevron-up" : "chevron-down"} size={18} color={color.green} />
            </Pressable>
          </>}
          {kind === "transaction" && details && <>
            <View style={ui.row}>
              <View style={ui.fill}><Field label={basis === "posted" ? "Posting date" : "Date"} value={date}
                onChangeText={value => { setDate(value); setDateChanged(true); }} maxLength={10} placeholder="YYYY-MM-DD" /></View>
              {basis === "exact" && <View style={ui.fill}><Field label="Time (24-hour)" value={time} onChangeText={setTime}
                placeholder={autoTime ? "Auto on save" : "HH:mm"} maxLength={5} /></View>}
            </View>
            <Choices label="Date certainty" values={["exact", "approximate", "posted"] as const} value={basis} onChange={setBasis}
              display={item => ({ exact: "Exact", approximate: "Approximate", posted: "Posting date" })[item]} />
            <Choices label="Amount certainty" values={["Exact", "Estimated"]} value={estimated} onChange={setEstimated} />
          </>}
          {(kind === "gold" || kind === "quote") && <Choices label="Karat" values={karat.options} value={purity} onChange={setPurity} />}
          {kind === "gold" && <>
            <Field label="Weight in grams" keyboardType="decimal-pad" value={grams} onChangeText={setGrams} />
            <Choices label="Cost certainty" values={["Exact", "Approximate"]} value={approximate} onChange={setApproximate} />
            <Field label="Purchase date (optional)" placeholder="YYYY-MM-DD" value={purchased} onChangeText={setPurchased} maxLength={10} />
            <Field label="Cost in USD (optional)" keyboardType="decimal-pad" value={cost} onChangeText={setCost} />
          </>}
          {kind === "quote" && <>
            <Field label="USD per gram" keyboardType="decimal-pad" value={perGram} onChangeText={setPerGram} />
            <Field label="Source URL (optional)" keyboardType="url" value={source} onChangeText={setSource} maxLength={400} />
          </>}
          {kind === "exchangeQuote" && <>
            <Field label="SYP when you sell 1 USD" keyboardType="decimal-pad" value={buy} onChangeText={setBuy} />
            <Field label="SYP when you buy 1 USD" keyboardType="decimal-pad" value={sell} onChangeText={setSell} />
          </>}
          {kind !== "exchangeQuote" && kind !== "settle" && (kind !== "transaction" || details) && <Field label="Note (optional)" value={note} onChangeText={setNote} multiline maxLength={2000} />}
          {error ? <Text accessibilityLiveRegion="polite" style={ui.error}>{error}</Text> : null}
          <Button label={saving ? "Saving…" : kind === "settle" ? "Record payment" : saveLabel ?? "Save entry"} disabled={saving} onPress={() => void submit()} />
          {record && kind !== "settle" && <Button label="Delete entry" variant="danger" disabled={saving} onPress={() => remove(record.id)} />}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  </Modal>;
}
