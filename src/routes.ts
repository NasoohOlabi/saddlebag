export const pages = {
  "/": "Overview",
  "/transactions": "Transactions",
  "/accounts": "Accounts",
  "/gold": "Gold",
  "/agent": "Chat",
  "/imports": "Imported sheets",
  "/settings": "Settings",
};

export type Page = keyof typeof pages;
export function currentPage(path: string): Page {
  return Object.hasOwn(pages, path) ? path as Page : "/";
}
