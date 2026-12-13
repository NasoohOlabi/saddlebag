import { createElement, LayoutDashboard, ArrowLeftRight, Wallet, Gem, MessagesSquare, Files, Settings2, Menu, X, type IconNode } from "lucide";
import { escape } from "./format.ts";
import { pages, type Page } from "./routes.ts";

export const icon = (node: IconNode) => createElement(node, { "aria-hidden": "true" }).outerHTML;
export const brand = '<a class="brand" href="/"><img src="/mark.svg" alt="خرج">Saddlebag</a>';
const icons: Record<Page, IconNode> = {
  "/": LayoutDashboard, "/transactions": ArrowLeftRight, "/accounts": Wallet,
  "/gold": Gem, "/agent": MessagesSquare, "/imports": Files, "/settings": Settings2,
};

export function workspace(root: HTMLElement, path: Page, name: string) {
  document.title = pages[path] + " · Saddlebag";
  const links = (Object.keys(pages) as Page[]).map(key =>
    '<a href="' + key + '"' + (path === key ? ' aria-current="page"' : '') + '>' + icon(icons[key]) + pages[key] + '</a>').join("");
  root.innerHTML = '<div class="workspace"><aside><div class="identity">' + brand +
    '<button class="text mobile" aria-label="Close navigation">' + icon(X) + '</button></div>' +
    '<nav aria-label="Workspace">' + links + '</nav><a class="profile" href="/settings"><b>' +
    escape(Array.from(name)[0]?.toUpperCase() || "S") + '</b><span>' + escape(name || "My account") + '</span></a></aside>' +
    '<div class="page"></div></div>';
  const rail = root.querySelector("aside")!;
  const page = root.querySelector<HTMLElement>(".page")!;
  const menu = document.createElement("button");
  menu.className = "text mobile menu";
  menu.ariaLabel = "Open navigation";
  menu.innerHTML = icon(Menu);
  root.prepend(menu);
  const drawer = document.createElement("dialog");
  drawer.className = "drawer";
  drawer.ariaLabel = "Navigation";
  menu.onclick = () => {
    root.append(drawer);
    drawer.append(rail);
    drawer.showModal();
  };
  rail.querySelector("button")!.onclick = () => drawer.close();
  drawer.onclick = event => { if (event.target === drawer) drawer.close(); };
  drawer.onclose = () => {
    page.before(rail);
    drawer.remove();
    menu.focus();
  };
  return page;
}
