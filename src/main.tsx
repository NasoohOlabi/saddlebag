import { getDocumentAsync } from "expo-document-picker";
import { File, Paths } from "expo-file-system";
import { clearSharedPayloads, getSharedPayloads, isAvailableAsync, shareAsync, type SharePayload } from "expo-sharing";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useContext, useEffect, useMemo, useRef, useState, type ComponentProps } from "react";
import { ActivityIndicator, Alert, BackHandler, FlatList, Keyboard, Linking, Pressable, ScrollView, StatusBar, StyleSheet, Text, ToastAndroid, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { decodeBackup, encodeBackup, type Backup } from "./backup.ts";
import { Editor, type EditRequest } from "./editor.tsx";
import { Settings } from "./settings.tsx";
import { Assistant } from "./assistant.tsx";
import { receiveScratch, Scratch } from "./scratch.tsx";
import { DeviceGate, Locked } from "./device.tsx";
import type { ScratchNote } from "./storage.ts";
import { money, today } from "./format.ts";
import { Accounts, Gold } from "./holdings.tsx";
import { summarize, type Archive, type Entry } from "./ledger.ts";
import { Overview, Pending, TransactionItem, type TransactionRow } from "./overview.tsx";
import { applicationId } from "expo-application";
import { RecurringPayments } from "./payments.tsx";
import { monthlyTotals, schedules } from "./recurring.ts";
import { saveDrafts, payRecurring, deleteEntry, listSheets, mergeBackup, readArchives, readEntries, readSheet, saveEntry, type SheetInfo } from "./storage.ts";
import { appName, Button, Choices, color, Field, Section, ui } from "./ui.tsx";

const tabs = [
  { title: "Overview", icon: "grid-outline" }, { title: "Transactions", icon: "swap-vertical-outline" },
  { title: "Accounts", icon: "wallet-outline" }, { title: "Gold", icon: "diamond-outline" },
  applicationId === "com.nasooholabi.saddlebag"
    ? { title: "More", icon: "ellipsis-horizontal" }
    : { title: "Settings", icon: "settings-outline" },
] as const satisfies readonly { title: string; icon: ComponentProps<typeof Ionicons>["name"] }[];
type Tab = (typeof tabs)[number]["title"];
function LegacyRecurringPayments({ records, edit }: { records: Backup["entries"]; edit: (request: EditRequest) => void }) {
  const [expanded, setExpanded] = useState(false);
  const plans = schedules(records);
  const totals = monthlyTotals(plans.map(row => row.entry));
  return <Section title="Recurring payments">
    {!!plans.length && <>
      <Text style={ui.amount}>{totals.map(t => money(t.currency, t.amount)).join(" + ")} / month</Text>
      <Text style={ui.muted}>Budget only. Annual costs are divided by 12. Each 30-day bill counts once.</Text>
      <Button variant="secondary" label={expanded ? "Hide payments" : `View payments (${plans.length})`}
        onPress={() => setExpanded(!expanded)} />
    </>}
    {expanded && plans.map(row => {
      const plan = row.entry;
      return <View style={ui.stack} key={row.id}>
        <View style={ui.divider} />
        <Text style={ui.label}>{plan.description}</Text>
        <Text style={ui.body}>{plan.amountEstimated ? "~" : ""}{money(plan.currency, plan.amount)} | {plan.interval}</Text>
        <Text style={ui.muted}>Next due {plan.nextDue ?? "unknown"} | Last paid {plan.lastPaid ?? "unknown"}</Text>
        <View style={ui.wrap}>
          <Button label="Record expense" onPress={() => edit({ kind: "transaction", paymentId: row.id,
            draft: { kind: "transaction", category: "Expense", date: today(), description: plan.description,
              currency: plan.currency, amount: -plan.amount, account: plan.account ?? "", amountEstimated: plan.amountEstimated } })} />
          <Button label="Edit" variant="secondary" onPress={() => edit({ kind: "recurring", record: row })} />
        </View>
      </View>;
    })}
    <Button label="Add recurring payment" variant="secondary" onPress={() => edit({ kind: "recurring" })} />
  </Section>;
}

const empty: Backup["entries"] = [];

function transactionText({ entry }: TransactionRow) {
  return [entry.description, entry.account, entry.date, entry.note, entry.category, entry.amount, money(entry.currency, entry.amount)]
    .join(" ").toLowerCase();
}

function ArchiveSheet({ sheet }: { sheet: Archive }) {
  const columns = Math.max(1, ...sheet.rows.map(row => row.length));
  return <ScrollView horizontal contentContainerStyle={{ minWidth: "100%" }}>
    <FlatList style={{ width: columns * 132 }} data={sheet.rows} keyboardShouldPersistTaps="handled"
      keyExtractor={(_, index) => String(index)} ListEmptyComponent={<Text style={styles.empty}>This sheet is empty.</Text>}
      renderItem={({ item, index }) => <View style={[styles.sheetRow, index % 2 === 0 && { backgroundColor: color.paper }]}>
        {Array.from({ length: columns }, (_, column) => <Text key={column} selectable style={styles.cell}>{String(item[column] ?? "")}</Text>)}
      </View>} />
  </ScrollView>;
}

function ImportedSheets({ select }: { select: (info: SheetInfo) => void }) {
  const [sheets, setSheets] = useState<SheetInfo[] | null>();
  useEffect(() => {
    let active = true;
    void listSheets().then(rows => { if (active) setSheets(rows); })
      .catch(() => { if (active) setSheets(null); });
    return () => { active = false; };
  }, []);
  if (sheets === undefined) return <ActivityIndicator accessibilityLabel="Listing sheets" />;
  if (!sheets) return <Text style={ui.error}>Couldn’t list imported sheets. Reopen More to try again.</Text>;
  return <Section title="Imported sheets">
    {!sheets.length && <Text style={ui.muted}>Sheets from your backup appear here after import.</Text>}
    {sheets.map(item => <Pressable key={JSON.stringify([item.workbook, item.tab])} accessibilityRole="button"
      onPress={() => select(item)} style={[ui.between, styles.archiveButton]}>
      <View style={ui.fill}><Text style={ui.label}>{item.tab}</Text><Text style={ui.muted}>{item.workbook} · {item.rowCount} rows</Text></View>
      <Ionicons name="chevron-forward" size={19} color={color.green} />
    </Pressable>)}
  </Section>;
}

function OpenSheet({ info }: { info: SheetInfo }) {
  const [sheet, setSheet] = useState<Archive | null>();
  useEffect(() => {
    let active = true;
    void readSheet(info).then(value => { if (active) setSheet(value); })
      .catch(() => { if (active) setSheet(null); });
    return () => { active = false; };
  }, [info]);
  if (sheet === undefined) return <ActivityIndicator accessibilityLabel="Opening sheet" />;
  if (!sheet) return <Text style={ui.error}>Couldn’t open this sheet. Go back and try again.</Text>;
  return <ArchiveSheet sheet={sheet} />;
}

function LedgerApp() {
  const [entries, setEntries] = useState<Backup["entries"]>();
  const [archiveRevision, setArchiveRevision] = useState(0);
  const [tab, setTab] = useState<Tab>("Overview");
  const [scratch, setScratch] = useState<boolean | ScratchNote>(false);
  const gated = useContext(Locked);
  const [pending, setPending] = useState<Array<SharePayload | "scratch" | "expense" | "chat">>([]);
  const [receiving, setReceiving] = useState(false);
  const [chatText, setChatText] = useState("");
  const [page, setPage] = useState<"Assistant" | "Settings" | "Chat settings">();
  useEffect(() => { if (page !== "Chat settings") setChatText(""); }, [page]);
  const [sheet, setSheet] = useState<SheetInfo>();
  const [edit, setEdit] = useState<EditRequest>();
  const [query, setQuery] = useState("");
  const [account, setAccount] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const locked = useRef(false);
  const data = entries ?? empty;

  async function load() {
    setLoadError(false);
    try { setEntries(await readEntries()); }
    catch { setLoadError(true); }
  }

  useEffect(() => { void load(); }, []);
  useEffect(() => {
    function receive(url?: string | null) {
      try {
        const shared = getSharedPayloads();
        if (shared.length) {
          clearSharedPayloads();
          setPending(queue => [...queue, ...shared]);
        } else {
          const action = url?.startsWith("saddlebag://") ? url.slice("saddlebag://".length) : "";
          if (action === "scratch" || action === "expense" || action === "chat") {
            setPending(queue => [...queue, action]);
          }
        }
      } catch { Alert.alert("Unable to read shared content"); }
    }
    const sub = Linking.addEventListener("url", event => receive(event.url));
    void Linking.getInitialURL().then(receive);
    return () => sub.remove();
  }, []);

  useEffect(() => {
    const action = pending[0];
    if (!action || gated || !entries || busy || receiving) return;
    if (edit || scratch || page) {
      if ((scratch && action === "scratch") || (page === "Assistant" && action === "chat")) {
        setPending(queue => queue.slice(1));
      } else {
        ToastAndroid.show("Close the current screen to open the pending shortcut or share.", ToastAndroid.LONG);
      }
      return;
    }
    setPending(queue => queue.slice(1));
    Keyboard.dismiss();
    if (action === "scratch") setScratch(true);
    else if (action === "expense") setEdit({ kind: "transaction" });
    else if (action === "chat") setPage("Assistant");
    else {
      setReceiving(true);
      void receiveScratch(action.shareType, action.value).then(setScratch)
        .catch(() => Alert.alert("Couldn’t import the share", "Try sharing a single image or plain text."))
        .finally(() => setReceiving(false));
    }
  }, [pending, gated, entries, busy, edit, scratch, page, receiving]);
  useEffect(() => {
    const handler = BackHandler.addEventListener("hardwareBackPress", () => {
      if (page) { setPage(page === "Chat settings" ? "Assistant" : undefined); return true; }
      if (sheet) { setSheet(undefined); return true; }
      if (tab !== "Overview") { setTab("Overview"); return true; }
      return false;
    });
    return () => handler.remove();
  }, [page, sheet, tab]);

  async function run(action: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    try { await action(); }
    finally { locked.current = false; setBusy(false); }
  }

  function persist(value: Entry, id?: string) {
    if (locked.current) return Promise.reject(new Error("Ledger is busy. Try again."));
    return run(async () => {
      if (edit?.paymentId) await payRecurring(edit.paymentId, value);
      else await saveEntry(value, id);
      setEdit(undefined);
      await load();
    });
  }

  function remove(id: string) {
    Alert.alert("Delete this entry?", "Its effect will be removed from your ledger.", [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: () => void run(async () => {
        try { await deleteEntry(id); setEdit(undefined); await load(); }
        catch { Alert.alert("Couldn’t delete the entry", "Try again."); }
      }) },
    ]);
  }

  function importFile() {
    void run(async () => {
      try {
        const result = await getDocumentAsync({ copyToCacheDirectory: true });
        if (result.canceled) return;
        const file = new File(result.assets[0].uri);
        let incoming: Backup;
        try { incoming = decodeBackup(await file.text()); }
        finally { if (file.exists) file.delete(); }
        const { added, imported } = await mergeBackup(incoming);
        if (imported) setArchiveRevision(revision => revision + 1);
        await load();
        Alert.alert("Import complete", `Added ${added} ledger entries and ${imported} sheets.`);
      } catch {
        Alert.alert("Couldn’t import the file", "Choose a Saddlebag JSON backup or ledger import and try again.");
      }
    });
  }

  function exportFile() {
    if (!entries) return;
    void run(async () => {
      try {
        if (!await isAvailableAsync()) throw new Error("Sharing is unavailable");
        const archives = await readArchives();
        const file = new File(Paths.cache, `saddlebag-${today()}.json`);
        file.create({ overwrite: true });
        await file.write(encodeBackup({ entries, archives }));
        await shareAsync(file.uri, { mimeType: "application/json", dialogTitle: "Export Saddlebag backup" });
      } catch {
        Alert.alert("Couldn’t share the backup", "Please try sharing the backup again.");
      }
    });
  }

  const summary = useMemo(() => summarize(data), [data]);
  const transactions = useMemo(() => data.flatMap(({ id, entry }) => entry.kind === "transaction" ? [{ id, entry }] : [])
    .sort((a, b) => b.entry.date.localeCompare(a.entry.date) || (b.entry.time ?? "").localeCompare(a.entry.time ?? "")), [data]);
  const accountNames = useMemo(() => [...new Set(transactions.map(row => row.entry.account))].sort(), [transactions]);
  const activeAccount = tab === "Transactions" ? account : "";
  const candidates = useMemo(() => activeAccount
    ? transactions.filter(({ entry }) => entry.account === activeAccount)
    : transactions, [transactions, activeAccount]);
  const search = tab === "Transactions" ? query.trim().toLowerCase() : "";
  const searching = search.length > 0;
  // Keep short search strings across keystrokes without retaining copies of long notes.
  const searchText = useMemo(() => searching ? candidates.map(row =>
    (row.entry.note?.length ?? 0) <= 256 ? transactionText(row) : undefined) : undefined, [candidates, searching]);
  const visible = useMemo(() => searchText
    ? candidates.filter((row, index) => (searchText[index] ?? transactionText(row)).includes(search))
    : candidates, [candidates, searchText, search]);
  const primary = tab === "Gold" ? { label: "Add gold", kind: "gold" as const } :
    tab === "Accounts" ? { label: "Count cash", kind: "balance" as const } : { label: "Add transaction", kind: "transaction" as const };

  function viewTransactions(name = "") {
    setAccount(name);
    setQuery("");
    setTab("Transactions");
  }

  return <>
  <View style={[ui.fill, page && styles.covered]} pointerEvents={page ? "none" : "auto"}
    importantForAccessibility={page ? "no-hide-descendants" : "auto"} collapsable={false}>
  <SafeAreaView style={styles.screen}>
    <StatusBar barStyle="dark-content" />
    {(tab !== "Settings" || sheet) && <View style={styles.header}>
      <View style={ui.fill}>
        <Text style={styles.brand}>{appName}</Text>
        <Text accessibilityRole="header" style={styles.pageTitle}>{sheet?.tab ?? tab}</Text>
      </View>
      {sheet ? <Button label="Back to sheets" variant="secondary" onPress={() => setSheet(undefined)} /> :
        tab === "More" ? <Button label="Settings" variant="secondary" onPress={() => setPage("Settings")} /> :
        entries && <Button label={primary.label} onPress={() => setEdit({ kind: primary.kind, account: tab === "Transactions" ? account : undefined })} />}
    </View>}
    <View style={ui.fill}>
    {loadError ? <View style={styles.content}><Text style={ui.error}>Couldn’t open the local ledger.</Text>
      <Button label="Retry" variant="secondary" onPress={() => void load()} /></View> : !entries ?
      <ActivityIndicator accessibilityLabel="Opening ledger" style={ui.fill} color={color.green} /> : sheet ? <OpenSheet info={sheet} /> :
      tab === "Settings" ? <Settings exportBackup={exportFile} exporting={busy} /> :
      tab === "Transactions" ? <FlatList data={visible} keyExtractor={row => row.id} keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.content} ListHeaderComponent={<View style={ui.stack}>
          <View style={ui.between}><Text style={ui.title}>Activity</Text>
            <Button label="Add expected income" variant="secondary" onPress={() => setEdit({ kind: "pendingIncome" })} /></View>
          {applicationId === "com.nasooholabi.saddlebag" ? <LegacyRecurringPayments records={data} edit={setEdit} />
            : <RecurringPayments records={data} edit={setEdit} />}
          <Pending entries={data} onEdit={setEdit} />
          <Field label="Search transactions" placeholder="Description, account, date or amount" value={query} onChangeText={setQuery} />
          {(accountNames.length > 0 || account) && <Choices label="Account filter"
            values={["", ...new Set([...(account ? [account] : []), ...accountNames])]} value={account}
            onChange={setAccount} display={name => name || "All accounts"} />}
        </View>}
        ListEmptyComponent={<Text style={ui.muted}>{transactions.length ? "No matching transactions." : "No transactions yet."}</Text>}
        renderItem={({ item }) => <TransactionItem row={item} onPress={() => setEdit({ kind: "transaction", record: item })} />} /> :
      <ScrollView key={tab} style={ui.fill} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {tab === "Overview" && <Overview openDay={page ? undefined : day => {
          setChatText("On " + day + ", I paid ");
          setPage("Assistant");
        }} entries={data} summary={summary} rows={transactions} onEdit={setEdit}
          viewTransactions={() => viewTransactions()} viewAccounts={() => setTab("Accounts")} />}
        {tab === "Accounts" && <Accounts summary={summary} entries={data} onEdit={setEdit} viewAccount={viewTransactions} />}
        {tab === "Gold" && <Gold summary={summary} entries={data} onEdit={setEdit} />}
        {tab === "More" && <>
          <Section title="Ledger data">
            <Text style={ui.muted}>Your ledger is stored on this device. Export a JSON backup to move it to another phone.</Text>
            <View style={ui.wrap}><Button label="Import JSON" onPress={importFile} disabled={busy} />
              <Button label="Export JSON" variant="secondary" onPress={exportFile} disabled={busy} /></View>
          </Section>
          <ImportedSheets key={archiveRevision} select={setSheet} />
        </>}
      </ScrollView>}
      {entries && tab !== "Settings" && !sheet && !loadError && !page && <View style={styles.shortcuts}>
        <Pressable accessibilityRole="button" accessibilityLabel="Scratch"
          onPress={() => { Keyboard.dismiss(); setScratch(true); }} style={styles.scratchButton}>
          <Ionicons name="pencil" size={19} color={color.dark} />
          <Text style={ui.label}>Scratch</Text>
        </Pressable>
      <Pressable accessibilityRole="button"
        accessibilityLabel="Open assistant" onPress={() => { Keyboard.dismiss(); setPage("Assistant"); }}
        style={({ pressed }) => [styles.chatButton, pressed && { backgroundColor: color.dark }]}>
        <Ionicons name="chatbubble-ellipses" size={26} color={color.paper} />
      </Pressable></View>}
    </View>
    <View accessibilityRole="tablist" style={styles.tabs}>{tabs.map(({ title, icon }) => <Pressable key={title}
      accessibilityRole="tab" accessibilityState={{ selected: title === tab }}
      onPress={() => { setTab(title); setPage(undefined); setSheet(undefined); }} style={styles.tab}>
      <View style={styles.tabIcon}>
        {tab === title && <View pointerEvents="none" style={styles.activeTab} />}
        <Ionicons name={icon} size={21} color={tab === title ? color.dark : color.muted} />
      </View>
      <Text style={[styles.tabText, tab === title && { color: color.dark, fontWeight: "700" }]}>{title}</Text>
    </Pressable>)}</View>
    {edit && <Editor records={data} request={edit} saving={busy} close={() => setEdit(undefined)} save={persist} remove={remove} />}
  </SafeAreaView>
  </View>
  {page === "Assistant" && <Assistant records={data} initialText={chatText} back={() => setPage(undefined)}
    settings={text => { setChatText(text); setPage("Chat settings"); }} save={rows => {
      if (locked.current) return Promise.reject(new Error("Ledger is busy."));
      return run(async () => { await saveDrafts(rows); await load(); });
    }} />}
  {scratch && <Scratch initial={typeof scratch === "object" ? scratch : undefined}
    records={data} close={() => setScratch(false)} reload={load} />}
  {(page === "Settings" || page === "Chat settings") && <SafeAreaView style={[styles.screen, StyleSheet.absoluteFill]}>
    <Settings backLabel={page === "Chat settings" ? "Back to chat" : "Back to More"}
      back={() => setPage(page === "Chat settings" ? "Assistant" : undefined)} />
  </SafeAreaView>}
  </>;
}

export default function App() {
  return <SafeAreaProvider><DeviceGate><LedgerApp /></DeviceGate></SafeAreaProvider>;
}

const styles = StyleSheet.create({
  covered: { opacity: 0 },
  screen: { flex: 1, backgroundColor: color.background },
  header: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 11, paddingHorizontal: 15 },
  brand: { color: color.green, fontWeight: "700", fontSize: 13, marginBottom: 2 },
  pageTitle: { color: color.ink, fontSize: 27, lineHeight: 34, fontWeight: "700", letterSpacing: -0.65 },
  content: { paddingHorizontal: 14, paddingBottom: 88, paddingTop: 4, gap: 12 },
  shortcuts: { position: "absolute", end: 16, bottom: 16, ...ui.row },
  scratchButton: { ...ui.row, gap: 6, height: 48, paddingHorizontal: 16, backgroundColor: color.mint, elevation: 4, borderRadius: 24 },
  chatButton: { width: 56, height: 56, borderRadius: 28,
    backgroundColor: color.green, elevation: 6, alignItems: "center", justifyContent: "center" },
  tabs: { flexDirection: "row", paddingVertical: 5, borderTopWidth: 1, borderTopColor: color.line, backgroundColor: color.paper },
  tab: { flex: 1, minHeight: 48, alignItems: "center", justifyContent: "center", gap: 2 },
  tabIcon: { paddingHorizontal: 11, paddingVertical: 3 },
  activeTab: { ...StyleSheet.absoluteFill, backgroundColor: color.mint, borderRadius: 14, overflow: "hidden" },
  tabText: { color: color.muted, fontSize: 11, textAlign: "center" },
  archiveButton: { minHeight: 48 },
  sheetRow: { flexDirection: "row", borderBottomWidth: 1, borderBottomColor: color.line },
  cell: { width: 132, borderRightWidth: 1, borderRightColor: color.line, padding: 8, color: color.ink },
  empty: { padding: 14, color: color.muted },
});
