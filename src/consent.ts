import { z } from "zod";
import { mcpScope } from "./auth.ts";
import { pool } from "./db.ts";

export async function activeMcpConsent(owner: string, clientId: string, scope = mcpScope) {
  const result = await pool.query(`
    SELECT 1 FROM "oauthConsent" WHERE "userId"=$1 AND "clientId"=$2 AND scopes ? $3
  `, [owner, clientId, scope]);
  return Boolean(result.rowCount);
}

export async function connectionsFor(owner: string) {
  const result = await pool.query(`
    SELECT c."clientId" AS id, COALESCE(a.name, c."clientId") AS name
    FROM "oauthConsent" c JOIN "oauthClient" a ON a."clientId"=c."clientId"
    WHERE c."userId"=$1 AND c.scopes ? $2 ORDER BY name
  `, [owner, mcpScope]);
  return z.array(z.object({ id: z.string(), name: z.string() })).parse(result.rows);
}

export async function revokeMcpConsent(owner: string, clientId: string) {
  await pool.query(`
    WITH removed AS (
      DELETE FROM "oauthConsent"
      WHERE "userId"=$1 AND "clientId"=$2 AND scopes ? $3 RETURNING "clientId"
    )
    UPDATE "oauthRefreshToken"
    SET revoked=now(), "rotationReplayResponse"=null, "rotationReplayExpiresAt"=null
    WHERE "userId"=$1 AND "clientId" IN (SELECT "clientId" FROM removed) AND revoked IS NULL
  `, [owner, clientId, mcpScope]);
}
