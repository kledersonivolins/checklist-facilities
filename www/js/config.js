// Configuração da plataforma. Sem supabaseUrl o app roda em MODO DEMONSTRAÇÃO
// (dados de exemplo salvos só neste navegador/aparelho).
export const CONFIG = {
  appName: 'Checklist Facilities',        // nome da plataforma (neutro; troque pela sua marca)
  supabaseUrl: 'https://uanchyibinpuykczdpke.supabase.co',                        // ex.: https://xxxx.supabase.co
  supabaseAnonKey: 'sb_publishable_33g67z4viju7x64iq-uulQ_aZsJPMUi',                    // chave pública (anon/publishable)
  publicAppUrl: 'https://checklist-facilities.vercel.app',                       // URL pública do app web (usada no QR code). Vazio = origem atual
  termsVersion: '1.0',
  privacyVersion: '1.0',
};
export const MODE = CONFIG.supabaseUrl ? 'supabase' : 'demo';
