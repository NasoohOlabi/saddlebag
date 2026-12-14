import "@fontsource-variable/inter/index.css";
import { A, Route, Router, useLocation, useNavigate, type RouteSectionProps } from "@solidjs/router";
import { createEffect, createSignal, ErrorBoundary, For, onCleanup, onMount, Show } from "solid-js";
import { Menu, X } from "lucide";
import { access, api, auth, authorize, bindForm, dialog, refreshLedger, accountList } from "./client.ts";
import { showAgent } from "./agent-client.ts";
import { icon, icons } from "./navigation.ts";
import { pages, currentPage, type Page } from "./routes.ts";
import { Accounts } from "./accounts.tsx";
import { Overview, Transactions, Gold, Settings, Imports } from "./views.tsx";
import { requested, requestLedger, refetch, session, refreshSession } from "./state.ts";
import "./ui.css";
import "./workspace.css";

const paths = Object.keys(pages) as Page[];

function Workspace(props: RouteSectionProps) {
  const location = useLocation();
  const path = () => currentPage(location.pathname);
  let drawer!: HTMLDialogElement;
  let chat!: HTMLDivElement;
  let started = false;
  const [failed, fail] = createSignal(false);
  const loadChat = async () => {
    started = true;
    fail(false);
    chat.textContent = "Opening chat…";
    try { await showAgent(chat, api, dialog, bindForm, () => refreshLedger(n => n + 1)); }
    catch { chat.textContent = ""; fail(true); }
  };
  createEffect(() => {
    const route = path();
    document.title = pages[route] + " · Saddlebag";
    drawer.close();
    document.querySelector<HTMLDialogElement>("dialog.modal")?.close();
    if (route === "/agent") {
      if (!started) void loadChat();
      else chat.dispatchEvent(new Event("resume-chat"));
    } else {
      chat.dispatchEvent(new Event("pause-chat"));
      if (route !== "/imports" && route !== "/settings") requestLedger(true);
    }
  });
  const refresh = async () => {
    if (document.hidden) return;
    const result = await auth.getSession();
    if (result.error) return;
    if (result.data?.user.id !== session()?.id) {
      window.location.reload();
      return;
    }
    if (requested()) void refetch();
    if (path() === "/agent") chat.dispatchEvent(new Event("resume-chat"));
  };
  document.addEventListener("visibilitychange", refresh);
  onCleanup(() => document.removeEventListener("visibilitychange", refresh));

  const links = (mobile = false) => <aside>
    <div class="identity"><A class="brand" href="/"><img src="/favicon.svg" alt="" />Saddlebag</A>
      {mobile && <button class="text mobile" aria-label="Close navigation" onClick={() => drawer.close()} innerHTML={icon(X)} />}
    </div>
    <nav aria-label="Workspace"><For each={paths}>{key =>
      <A href={key} end onClick={() => drawer.close()}><span innerHTML={icon(icons[key])} />{pages[key]}</A>
    }</For></nav>
    <A class="profile" href="/settings"><b>{session()?.name?.slice(0, 1).toUpperCase()}</b><span>{session()?.name}</span></A>
  </aside>;

  return <div class="workspace">
    {links()}
    <button class="text mobile menu" aria-label="Open navigation" onClick={() => drawer.showModal()} innerHTML={icon(Menu)} />
    <dialog ref={drawer} class="drawer" aria-label="Navigation" onClick={e => { if (e.target === drawer) drawer.close(); }}>{links(true)}</dialog>
    <nav class="tabs" aria-label="Quick access">
      <For each={["/", "/transactions", "/accounts", "/agent"] as const}>{key =>
        <A end href={key}><span innerHTML={icon(icons[key])} />{key === "/transactions" ? "Activity" : pages[key]}</A>
      }</For>
      <button class="text" onClick={() => drawer.showModal()}><span innerHTML={icon(Menu)} />More</button>
    </nav>
    <div class="page">
      <div innerHTML={accountList} />
      <div ref={chat} hidden={path() !== "/agent"} />
      <Show when={path() === "/agent" && failed()}><button onClick={loadChat}>Retry chat</button></Show>
      <ErrorBoundary fallback={(_, reset) => <div class="loading">Couldn’t load your ledger. <button onClick={() => { void refetch(); reset(); }}>Retry</button></div>}>
        {props.children}
      </ErrorBoundary>
    </div>
  </div>;
}

function AuthScreen() {
  const navigate = useNavigate();
  let host!: HTMLDivElement;
  onMount(() => {
    if (session() && location.pathname === "/consent") {
      void authorize(host).catch(() => { host.textContent = "Couldn’t authorize this connection."; });
    } else access(host, async () => {
      if (location.pathname === "/sign-in" || location.pathname === "/activate") navigate("/", { replace: true });
      await refreshSession();
    });
  });
  return <div ref={host} />;
}

function Gate(props: RouteSectionProps) {
  return <Show when={!session.error} fallback={<div class="loading">Session unavailable. <button onClick={() => window.location.reload()}>Retry</button></div>}>
    <Show when={!session.loading} fallback={<p class="loading">Opening Saddlebag…</p>}>
      <Show when={session() && !["/activate", "/consent"].includes(location.pathname)} fallback={<AuthScreen />}>
        <Workspace {...props} />
      </Show>
    </Show>
  </Show>;
}

export default function App() {
  onMount(() => { if ("serviceWorker" in navigator) void navigator.serviceWorker.register("/sw.js").catch(() => {}); });
  return <Router root={Gate} explicitLinks scrollRestoration>
    <Route path={["/", "/sign-in", "/activate", "/consent"]} component={Overview} />
    <Route path="/transactions" component={Transactions} />
    <Route path="/accounts" component={Accounts} />
    <Route path="/gold" component={Gold} />
    <Route path="/imports" component={Imports} />
    <Route path="/settings" component={() => <Settings user={session()!} />} />
    <Route path="/agent" component={() => null} />
  </Router>;
}
