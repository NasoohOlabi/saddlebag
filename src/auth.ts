import { betterAuth } from "better-auth";
import { getMigrations } from "better-auth/db/migration";
import { jwt, twoFactor } from "better-auth/plugins";
import { mcp } from "@better-auth/mcp";
import { z } from "zod";
import { migrateLedger, pool } from "./db.ts";

export const config = z.object({
  DATABASE_URL: z.string().min(1),
  APP_URL: z.url(),
  AUTH_SECRET: z.string().min(32),
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  TELEGRAM_BOT_TOKEN: z.string().regex(/^\d+:[\w-]{25,}$/).optional(),
  TELEGRAM_WEBHOOK_SECRET: z.string().regex(/^[\w-]{32,256}$/).optional(),
  TELEGRAM_BOT_NAME: z.string().regex(/^\w{5,32}$/).optional(),
}).parse(process.env);

export const origin = new URL(config.APP_URL).origin;
export const resource = origin + "/mcp";
export const mcpScope = "ledger:read";
export const historyScope = "ledger:history";
const secure = origin.startsWith("https:");
if (!secure && !["localhost", "127.0.0.1"].includes(new URL(origin).hostname)) {
  throw new Error("APP_URL must use HTTPS");
}

export function makeAuth(sendResetPassword?: (message: { url: string }) => Promise<void>, disableSignUp = false) {
  return betterAuth({
    appName: "خرج",
    baseURL: origin,
    secret: config.AUTH_SECRET,
    database: pool,
    trustedOrigins: [origin],
    advanced: { useSecureCookies: secure },
    disabledPaths: ["/token", "/request-password-reset", "/forget-password"],
    session: { expiresIn: 7 * 86400, updateAge: 86400, freshAge: 900 },
    user: { changeEmail: { enabled: false } },
    emailAndPassword: {
      enabled: true,
      disableSignUp,
      minPasswordLength: 14,
      maxPasswordLength: 128,
      revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: 7 * 86400,
      sendResetPassword,
    },
    rateLimit: {
      enabled: true,
      storage: "database",
      window: 60,
      max: 100,
      customRules: {
        "/sign-in/email": { window: 60, max: 8 },
        "/sign-up/email": { window: 60, max: 5 },
        "/two-factor/verify-totp": { window: 60, max: 5 },
        "/oauth2/register": { window: 60, max: 5 },
      },
    },
    plugins: [
      twoFactor({ issuer: "خرج" }),
      jwt({ disableSettingJwtHeader: true }),
      mcp({
        resource,
        loginPage: "/sign-in",
        consentPage: "/consent",
        scopes: ["openid", "profile", "offline_access", mcpScope, historyScope],
        clientRegistrationDefaultScopes: ["openid", "profile", "offline_access", mcpScope],
        clientRegistrationAllowedScopes: [historyScope],
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
        clientRegistrationDefaultApplicationType: "infer",
        grantTypes: ["authorization_code", "refresh_token"],
        accessTokenExpiresIn: 300,
        refreshTokenReuseInterval: 0,
      }),
    ],
  });
}

export const auth = makeAuth(undefined, process.env.SIGNUP_CLOSED === "1");

export async function initialize() {
  const lock = await pool.connect();
  try {
    await lock.query("SELECT pg_advisory_lock(873241533)");
    const migrations = await getMigrations(auth.options);
    await migrations.runMigrations();
    await migrateLedger();
  } finally {
    try { await lock.query("SELECT pg_advisory_unlock(873241533)"); }
    finally { lock.release(); }
  }
}
