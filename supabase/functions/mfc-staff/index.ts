import { createClient } from "npm:@supabase/supabase-js@2.90.1";

const headers = {
  "Access-Control-Allow-Origin": "https://chcode-us.github.io",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
};
const reply = (status: number, error?: string) =>
  Response.json({ ok: status === 200, error }, { status, headers });
const url = Deno.env.get("SUPABASE_URL")!;
const options = {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
    detectSessionInUrl: false,
  },
};
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers });
  if (req.method !== "POST") return reply(405);
  const authorization = req.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return reply(401);
  try {
    const client = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
      ...options,
      global: { headers: { Authorization: authorization } },
    });
    const {
      data: { user },
      error,
    } = await client.auth.getUser(authorization.slice(7));
    if (error || !user) return reply(401);
    const { data: access } = await client.rpc("mfc_read", { scope: "staff" });
    if (
      access?.role !== "admin" ||
      access.me !== user.id ||
      !Array.isArray(access.members)
    )
      return reply(403);
    const { action, id, details = {}, password } = await req.json();
    if (!["add", "edit", "block", "unblock", "remove"].includes(action))
      return reply(400);
    if (action !== "add" && !access.members.includes(id)) return reply(403);
    if (
      id === user.id &&
      (action !== "edit" || details.role !== "admin" || password)
    )
      return reply(403);
    const service = createClient(
      url,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
      options,
    );
    const admin = service.auth.admin;
    let member = id;
    if (action === "add" || action === "edit") {
      if (
        !/^[a-z0-9][a-z0-9_-]{2,39}$/.test(details.login) ||
        !["admin", "operator"].includes(details.role) ||
        ![details.job, details.name, details.desk].every(
          (v) => typeof v === "string" && v.length <= 240,
        ) ||
        !details.name.trim() ||
        !details.job.trim()
      )
        return reply(400, "profile");
      if (
        (action === "add" || password) &&
        (typeof password !== "string" ||
          password.length < 12 ||
          new TextEncoder().encode(password).length > 72)
      )
        return reply(400, "password");
      const email = details.login + "@staff.example.com";
      if (action === "add") {
        const { data, error } = await admin.createUser({
          email,
          password,
          email_confirm: true,
        });
        if (error || !data.user) return reply(409, "login");
        member = data.user.id;
      } else {
        const { data } = await admin.getUserById(id);
        if (!data.user) return reply(409, "login");
        if (data.user.email !== email || password) {
          const { error } = await admin.updateUserById(id, {
            email,
            email_confirm: true,
            ...(password ? { password } : {}),
          });
          if (error) return reply(409, "login");
        }
      }
    }
    const { error: failed } = await service.rpc("mfc_staff_write", {
      actor_id: user.id,
      action,
      member,
      details,
    });
    if (failed) {
      if (action === "add") await admin.deleteUser(member);
      return reply(409, "conflict");
    }
    if (action === "remove") {
      const { error } = await admin.deleteUser(member);
      if (error) return reply(409, "cleanup");
    }
    return reply(200);
  } catch {
    return reply(400, "request");
  }
});
