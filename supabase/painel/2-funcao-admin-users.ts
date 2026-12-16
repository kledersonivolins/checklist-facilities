// Versão em arquivo único para colar no painel do Supabase (Edge Functions → Deploy a new function → Via Editor).
import { createClient } from "npm:@supabase/supabase-js@2";
// Ajuste ALLOWED_ORIGINS (secret da função) com o domínio do Netlify e "https://localhost" (APK).
const allowed = (Deno.env.get("ALLOWED_ORIGINS") ?? "*").split(",").map((s) => s.trim());
function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("origin") ?? "";
  const allow = allowed.includes("*") ? "*" : (allowed.includes(origin) ? origin : allowed[0]);
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}
function json(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status, headers: { ...corsHeaders(req), "Content-Type": "application/json" },
  });
}
// Gestão de funcionários pelo administrador da empresa cliente.
// Ações: create, reset_password. (PIN e ativação são feitos via RPC/RLS no app.)

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(req) });
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer /, "");
  const { data: caller } = await admin.auth.getUser(jwt);
  if (!caller?.user) return json(req, { error: "Não autenticado" }, 401);
  const { data: me } = await admin.from("profiles").select("id, company_id, role, active").eq("id", caller.user.id).single();
  if (!me || me.role !== "admin" || !me.active) return json(req, { error: "Somente administradores" }, 403);

  let body: Record<string, string>;
  try { body = await req.json(); } catch { return json(req, { error: "JSON inválido" }, 400); }

  if (body.action === "create") {
    const role = body.role;
    if (!["admin", "leader", "executor"].includes(role) || !body.full_name?.trim()) {
      return json(req, { error: "Nome e perfil são obrigatórios" }, 400);
    }
    const usesPin = !body.email;
    if (usesPin && (!body.login_code || !/^[0-9]{4,6}$/.test(body.pin ?? ""))) {
      return json(req, { error: "Sem e-mail, informe matrícula e PIN (4 a 6 dígitos)" }, 400);
    }
    if (!usesPin && (body.password ?? "").length < 8) {
      return json(req, { error: "Senha deve ter ao menos 8 caracteres" }, 400);
    }
    const email = usesPin ? `${crypto.randomUUID()}@pin.invalid` : body.email.trim().toLowerCase();
    const password = usesPin ? crypto.randomUUID() + crypto.randomUUID() : body.password;
    const { data: created, error: e1 } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (e1 || !created.user) return json(req, { error: e1?.message ?? "Falha ao criar usuário" }, 400);

    const { data: profile, error: e2 } = await admin.from("profiles").insert({
      id: created.user.id, company_id: me.company_id, full_name: body.full_name.trim(),
      email: usesPin ? null : email, role, login_code: body.login_code?.trim() || null,
    }).select().single();
    if (e2) {
      await admin.auth.admin.deleteUser(created.user.id);
      return json(req, { error: e2.message }, 400);
    }
    if (body.pin) {
      const { error: e3 } = await admin.rpc("set_user_pin", { p_user: created.user.id, p_pin: body.pin });
      if (e3) return json(req, { error: e3.message, profile }, 400);
    }
    return json(req, { profile });
  }

  if (body.action === "reset_password") {
    const { data: target } = await admin.from("profiles").select("id, company_id").eq("id", body.user_id).single();
    if (!target || target.company_id !== me.company_id) return json(req, { error: "Usuário não encontrado" }, 404);
    if ((body.password ?? "").length < 8) return json(req, { error: "Senha deve ter ao menos 8 caracteres" }, 400);
    const { error } = await admin.auth.admin.updateUserById(target.id, { password: body.password });
    if (error) return json(req, { error: error.message }, 400);
    return json(req, { ok: true });
  }
  return json(req, { error: "Ação desconhecida" }, 400);
});
