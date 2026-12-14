import { createElement, LayoutDashboard, ArrowLeftRight, Wallet, Gem, MessagesSquare, Files, Settings2, type IconNode } from "lucide";
import { type Page } from "./routes.ts";

export const icon = (node: IconNode) => createElement(node, { "aria-hidden": "true" }).outerHTML;
export const brand = '<a class="brand" href="/"><img src="/favicon.svg" alt="خرج">Saddlebag</a>';
export const icons: Record<Page, IconNode> = {
  "/": LayoutDashboard, "/transactions": ArrowLeftRight, "/accounts": Wallet,
  "/gold": Gem, "/agent": MessagesSquare, "/imports": Files, "/settings": Settings2,
};
