import { open, seal, type Keyring } from "@/lib/crypto/secretBox";

/*
  Short-lived, encrypted cookie that carries the OAuth state (and PKCE verifier) from
  /api/xero/connect to /api/xero/callback, bound to the user and tenant that started it.
  Encrypted and authenticated, so it cannot be read or altered by the browser.
*/

export const FLOW_COOKIE = "cp_xero_oauth";
export const FLOW_MAX_AGE_SECONDS = 600;
const AAD = "xero-oauth-flow";

export type FlowState = {
  state: string;
  codeVerifier: string | null;
  tenantId: string;
  userId: string;
  createdAt: number;
};

export function sealFlow(flow: FlowState, keyring: Keyring): string {
  const sealed = seal(JSON.stringify(flow), AAD, keyring);
  return `${sealed.keyVersion}.${sealed.ciphertext}`;
}

export function openFlow(cookie: string, keyring: Keyring, now = Date.now()): FlowState | null {
  const dot = cookie.indexOf(".");
  if (dot < 1) return null;
  try {
    const flow = JSON.parse(
      open({ keyVersion: Number(cookie.slice(0, dot)), ciphertext: cookie.slice(dot + 1) }, AAD, keyring),
    ) as FlowState;
    if (now - flow.createdAt > FLOW_MAX_AGE_SECONDS * 1000 || flow.createdAt > now + 60_000) return null;
    return flow;
  } catch {
    return null;
  }
}
