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
// Login de executor por código da empresa + matrícula + PIN.
// O PIN é conferido no banco (hash bcrypt, com bloqueio após 5 erros) e a função
// devolve um token de uso único que o app troca por uma sessão (verifyOtp).

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(req) });
  if (req.method !== "POST") return json(req, { error: "Método não permitido" }, 405);
  try {
    const { company, code, pin } = await req.json();
    if (typeof company !== "string" || typeof code !== "string" || !/^[0-9]{4,6}$/.test(String(pin))) {
      return json(req, { error: "Dados inválidos" }, 400);
    }
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: userId, error } = await admin.rpc("verify_pin", {
      p_company_slug: company, p_login_code: code, p_pin: String(pin),
    });
    if (error) return json(req, { error: error.message }, 429);
    if (!userId) return json(req, { error: "Código, matrícula ou PIN incorretos" }, 401);

    const { data: u, error: e1 } = await admin.auth.admin.getUserById(userId);
    if (e1 || !u?.user?.email) return json(req, { error: "Usuário sem acesso" }, 401);
    const { data: link, error: e2 } = await admin.auth.admin.generateLink({ type: "magiclink", email: u.user.email });
    if (e2) return json(req, { error: "Falha ao gerar sessão" }, 500);
    return json(req, { token_hash: link.properties.hashed_token });
  } catch (_e) {
    return json(req, { error: "Requisição inválida" }, 400);
  }
});
