const base = Deno.env.get("SUPABASE_URL")!;
const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
const headers = {
  "Access-Control-Allow-Origin": "https://chcode-us.github.io",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
};

async function post(path: string, body: unknown, key: string, bearer = key) {
  const response = await fetch(base + path, {
    method: "POST",
    headers: { apikey: key, Authorization: "Bearer " + bearer, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error("denied");
  return response.status === 204 ? null : response.json();
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers });
  const denied = () => Response.json({ error: "device_denied" }, { status: 403, headers });
  if (req.method !== "POST") return denied();
  let temporaryToken: string | undefined;
  try {
    const { device, code } = await req.json();
    if (typeof device !== "string" || !/^[0-9a-f]{64}$/.test(device) || typeof code !== "string" || !/^\d{6}$/.test(code)) return denied();
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(device));
    const digest = Array.from(new Uint8Array(bytes), x => x.toString(16).padStart(2, "0")).join("");
    const [trusted] = await post("/rest/v1/rpc/mfc_claim_device", {device_hash: digest}, service);
    if (!trusted) return denied();
    // Keep the first-factor credential inside this function until Auth confirms TOTP.
    const link = await post("/auth/v1/admin/generate_link", {type:"magiclink", email:trusted.account_email}, service);
    if (link.id !== trusted.owner_id || !link.hashed_token) return denied();
    const pending = await post("/auth/v1/verify", {type:"magiclink", token_hash:link.hashed_token}, anon);
    temporaryToken = pending.access_token;
    if (pending.user?.id !== trusted.owner_id) return denied();
    const path = "/auth/v1/factors/" + trusted.factor_id;
    const challenge = await post(path + "/challenge", {}, anon, temporaryToken);
    const verified = await post(path + "/verify", {challenge_id:challenge.id, code}, anon, temporaryToken);
    temporaryToken = verified.access_token;
    const claims = JSON.parse(atob(verified.access_token.split(".")[1].replace(/-/g,"+").replace(/_/g,"/")));
    if (claims.aal !== "aal2" || claims.sub !== trusted.owner_id) return denied();
    const profile = await post("/rest/v1/rpc/mfc_read", {scope:"version"}, anon, verified.access_token);
    if (!profile) return denied();
    temporaryToken = undefined;
    return Response.json({access_token:verified.access_token,refresh_token:verified.refresh_token,expires_in:verified.expires_in}, {headers});
  } catch {
    return denied();
  } finally {
    if (temporaryToken) await post("/auth/v1/logout?scope=local", {}, anon, temporaryToken).catch(() => {});
  }
});
