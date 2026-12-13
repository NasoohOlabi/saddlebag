export const models = {
  "gpt-6-luna": "Luna",
  "gpt-6.2-sol": "Sol",
} as const;

export const efforts = {
  none: "None",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra high",
  max: "Max",
} as const;

export type ModelChoice = { model: keyof typeof models; effort: keyof typeof efforts };

export function supportsEffort(model: ModelChoice["model"], effort: string) {
  return effort !== "none" || model === "gpt-6-luna";
}

export function defaultChoice(managed: boolean): ModelChoice {
  return { model: managed ? "gpt-6-luna" : "gpt-6.2-sol", effort: "low" };
}
