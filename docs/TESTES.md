# Relatório de testes — 16/12/2026

## Automatizados (todos passando)

### Banco de dados — `tests/sql/run.sh` (Postgres 16 local com stubs de auth/storage do Supabase): 30 verificações
- Isolamento entre empresas: B não vê, não altera, não insere e não marca dados de A
- PIN: tabela inacessível pela API, hash bcrypt, PIN certo/errado, PIN não vale em outra empresa
- Conflito: a marcação mais antiga que chega depois perde; histórico guarda as duas
- Item crítico sem foto é recusado; escrita direta em `marks` é bloqueada
- Executor não assina; líder assina uma única vez (imutável); líder não muda o próprio papel
- Fechamento de turno conta pendências e avisa líderes; líder resolve pendência
- Limite de salas do plano; admin cliente não altera plano/status, mas altera nome e cores
- Admin do sistema vê todas as empresas e altera status; fechamento automático executa
- `seed_demo.sql` testado: 2 salas, 10 itens, 1 semana

### Fluxo completo no navegador — `tests/e2e/flow.test.js` (Chromium, modo demonstração): 29 verificações
1. Login de executor por código da empresa + matrícula + PIN (PIN errado recusado)
2. Aceite LGPD no primeiro acesso
3. Itens do dia e do turno (semanal/mensal só no dia certo)
4. Marcar feito / não feito com observação / não aplicável; nome e hora gravados
5. Item crítico exige foto; foto comprimida (2400×1800, 124 KB → 1280×960, 15 KB)
6. Offline: continua marcando; fila no IndexedDB
7. Recarregar sem internet: app abre (service worker) e mantém a fila
8. Fechar turno offline → fila; ao reconectar sincroniza tudo, fila zerada
9. Fechar turno com itens não marcados → pendências
10. Conflito: a marcação mais recente vence; histórico com 3 registros (1 substituído)
11–12. Executor não vê menus de gestão; logout
13. Líder recebe notificação de turno fechado com pendências
14. Líder resolve pendência; lista de não conformidades
15. Grade mensal: domingos e feriados em cinza; toque na célula mostra quem marcou, quando e o histórico
16. Semana sem assinatura destacada; assinatura com o mouse; nome e data gravados
17. PDF da grade (layout do papel)
18. Relatórios: % por sala, item, turno e dia
19. Excel (.xlsx) com resumo, cortes, pendências, não conformidades, marcações e grade
20. Líder bloqueado nos cadastros
21–22. Admin cadastra sala, item semanal crítico, QR code; desativar/ativar
23. Admin cria executor com PIN (não fica em texto puro)
24. Personalização: nome, cor e logo aplicados no app
25. Isolamento no app: outra empresa não vê nada da empresa demo
26–27. Admin do sistema edita plano (sem valores pré-definidos); limite de salas aplicado
28. Layout em 360×740 sem rolagem horizontal
29. Nenhum erro de JavaScript no console

### Outros
- Edge Functions `pin-login` e `admin-users`: checagem de tipos com `deno check` (OK). Não foram executadas.
- APK: compilado; `aapt2` confere pacote, SDK alvo 37, permissões e os 46 arquivos do app embutidos.
- AAB: compilado (sem assinatura).

## Não testado
- **APK em aparelho ou emulador**: o ambiente não tem virtualização. Câmera, QR pela câmera, notificações locais e lembrete de turno no Android não foram vistos funcionando.
- **Supabase real**: o projeto não foi criado. SQL e RLS foram testados num Postgres local com stubs. O backend `supabase.js`, as Edge Functions e o Storage não foram executados.
- **Leitura de QR pela câmera** (sem câmera no ambiente). A digitação manual do código e a geração do QR foram testadas.
- **Netlify**: nada foi publicado.
