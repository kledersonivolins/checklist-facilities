// Configuração da plataforma. Sem supabaseUrl o app roda em MODO DEMONSTRAÇÃO
// (dados de exemplo salvos só neste navegador/aparelho).
export const CONFIG = {
  appName: 'Checklist Facilities',        // nome da plataforma (neutro; troque pela sua marca)
  supabaseUrl: '',                        // ex.: https://xxxx.supabase.co
  supabaseAnonKey: '',                    // chave pública (anon/publishable)
  publicAppUrl: '',                       // URL pública do app web (usada no QR code). Vazio = origem atual
  termsVersion: '1.0',
  privacyVersion: '1.0',
};
export const MODE = CONFIG.supabaseUrl ? 'supabase' : 'demo';
