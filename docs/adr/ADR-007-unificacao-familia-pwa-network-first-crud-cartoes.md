# ADR-007: Unificação do Código da Família, PWA Network-First com Refresh Seguro e CRUD Confiável de Cartões/Compras

**Status:** Aceito para Planejamento e Implementação  
**Data:** 01/12/2026  
**Decisores:** Maia (Arquiteta de Software e Dados), Stella (Tech Lead)  
**Contexto:** Conflito entre "Código da família" de Configurações vs Perfil, erro `Missing or insufficient permissions` no GitHub Pages, PWA preso no cache `dnm-v2` e lacunas/bugs no CRUD de cartões e compras no cartão.

---

## 1. Contexto e Diagnóstico

### 1.1 Unificação do Código da Família e Permissões Firestore
1. **Divergência entre UIs:**
   - Em *Orçamento > Configurações* (`#sec-config`, `#familia-status`, `#familia-id`), o app exibia o ID interno do documento (`familiaId`, ex.: `familia-alex-gabi` ou UID do usuário).
   - Em *Perfil > Código da Família* (`#m-convite-circulo`, `#cv-codigo-txt`), `abrirModalConviteCirculo()` chamava incondicionalmente `gerarCodigoFamilia()`, **sobrescrevendo o código `FAM-XXXXXX` a cada abertura de tela** e exibindo um valor diferente do que constava em Configurações e em `#sec-familia` (`#fam-codigo-conectado` hardcoded).
2. **Erro `Missing or insufficient permissions`:**
   - O app é hospedado no GitHub Pages (estático). O arquivo local `firestore.rules` não é publicado automaticamente no Firebase Console (`controle-de-despesas-8bd81`).
   - Enquanto as regras publicadas no Console exigiam que o UID estivesse previamente em `membrosUids`, qualquer novo membro tentando entrar com `FAM-BYF5F1` era bloqueado em `transaction.get(famDocRef)`.
   - Adicionalmente, `gerarCodigoFamilia()` fazia `set()` sem `await`/feedback visual e `entrarComCodigoFamilia()` engolia `permission-denied` nos `try/catch` de busca inicial.

### 1.2 Cache Preso no PWA (`sw.js`)
- `sw.js` (`CACHE_NAME = 'dnm-v2'`) utiliza **Cache-First** irrestrito para todas as requisições `GET`, devolvendo sempre `index.html` e `app.js` antigos no celular instalado.
- `app.js` registra `./sw.js` sem `updateViaCache: 'none'` e não possui fluxo de atualização forçada no cabeçalho.

### 1.3 CRUD de Cartões e Compras no Cartão
1. **Incompatibilidade de IDs (String vs Number):** `cancelarAssinaturaCartao()` e `excluirCompraCartao()` usam `===` contra `id` numérico quando o HTML passa `String(c.id)` entre aspas — quebrando a exclusão e o cancelamento de assinatura na UI. `atualizarPreviewCompraModal()` usa `parseInt` (quebra IDs alfanuméricos como `'agi'`). `renderGastos()` interpola `abrirFaturaCartao(${c.id})` sem aspas.
2. **Ausência de Update de Compras:** Não há edição de compras já lançadas (`#m-compra-cartao` não suporta modo edição).
3. **Competência e Reconciliação:** `salvarCompraCartao()`, `excluirCompraCartao()` e `cancelarAssinaturaCartao()` reabrem `#m-fatura-cartao` usando `mesAtual` em vez da competência visualizada (`faturaMesCompetencia`) e a exclusão/edição não reconcilia `S.faturasCartao`.
4. **Dupla Contagem e Schema:** `addGasto()` com `origem === 'cartao'` grava simultaneamente em `S.gastos` e `S.comprasCartao`, gerando dupla contagem em `calcTotais()`, `calcularStatusTetosCategorias()` e `calcularTop10GastosDoMes()`. `confirmarLancamentoCupomFiscal()` grava campos incompatíveis (`valorParcela`/`dataCompra` em vez de `val`/`data`). `salvarCartao()` e `salvarCompraCartao()` aplicam `escapeHtml()` antes da persistência (duplo escaping).

---

## 2. Decisões Arquiteturais

### 2.1 Fonte Única de Verdade para Código da Família (`S.codigoFamilia`)
- Instituir `S.codigoFamilia` (formato `FAM-XXXXXX`) como o **código compartilhável único e persistente** da família no documento `usuarios/{familiaId}`, sincronizado via `onSnapshot` com todos os membros e espelhado em `circulo.codigoConvite`.
- `abrirModalConviteCirculo()` passa a **exibir o código ativo existente** caso válido e não expirado, e só gera um novo código quando o usuário acionar explicitamente `gerarNovoConviteModal()` (ou se não houver código ativo).
- `obterInfoCodigoFamiliaAtual()` e `updateFamiliaStatus()` centralizam a leitura e atualização de **todos** os pontos da UI (`#familia-status`, `#familia-id`, `#fam-codigo-tag`, `#fam-codigo-conectado`, `#perfil-circulo-nome`, `#perfil-status-nuvem`, `#cv-codigo-txt`), exibindo o mesmo código canônico nos dois lugares e mantendo `familiaId` apenas como referência técnica secundária.
- Tanto `#familia-id` (Configurações) quanto `#input-codigo-entrar-familia` (Perfil) convergem para `entrarComCodigoFamilia()`.
- **Erro de Permissão Firestore:** Erros `permission-denied` deixam de ser engolidos; `tratarErroPermissaoFirestore(err)` exibe orientação objetiva ao usuário/administrador para publicar `firestore.rules` no Firebase Console (`controle-de-despesas-8bd81`).
- **Hardening de `firestore.rules`:** Restringir `contas/{uid}` a `estaAutenticado() && request.auth.uid == uid` (compatível com 100% das chamadas em `app.js`), mantendo `codigosFamilia/{codigo}` e `usuarios/{familiaId}` liberados para `estaAutenticado()` até eventual migração para Cloud Functions.

### 2.2 PWA Network-First (`dnm-v3`) + Botão `🔄 Atualizar` sem Perder Login
- **`sw.js` (`dnm-v3`):**
  - Ignorar requisições não-`GET` e origens externas de API/Auth/Firestore/Gemini (não cachear chamadas dinâmicas de `googleapis.com` / `firebaseapp.com`).
  - **Network-First** (`fetch(..., { cache: 'no-cache' })` com fallback offline para `CacheStorage`) para o App Shell: `./`, `./index.html`, `./app.js`, `./sw.js`, `./manifest.json` e `request.mode === 'navigate'`.
  - **Cache-First / SWR** apenas para assets estáticos locais (ex.: `./icons/*`).
  - Suporte a `SKIP_WAITING` via `postMessage` e limpeza de versões antigas (`dnm-v2`) no evento `activate`.
- **`app.js` + `index.html`:**
  - Registrar SW com `{ updateViaCache: 'none' }`.
  - Botão `#btn-header-refresh` (`🔄`) em `#header-top-bar` aciona `atualizarAppCompleto()`:
    1. Flush imediato de `saveTimer` pendente + `loadFromCloud()` (servidor -> estado local preservando `S.membroAtivoId` e `apiKey`).
    2. Verificação de conectividade real antes de invalidar cache (se offline, preserva cache local e avisa).
    3. Limpeza exclusiva de `window.caches` (`CacheStorage`) + `reg.update()` / `SKIP_WAITING` + `location.reload()`.
    4. **Proibição absoluta:** Nunca limpar `localStorage` (`dnm_sessao_ativa`, `dnm_familia_id`, `dnm_meu_membro_id`, `dnm_data`, `dnm_key`) nem `IndexedDB` do Firebase Auth (`firebaseLocalStorageDb`).

### 2.3 CRUD Completo de Cartões e Compras + Integridade Contábil
1. **Normalização de IDs:** Toda comparação de `cartao.id`, `compra.id` e `compra.cartaoId` deve usar `String(a) === String(b)`. Toda interpolação em `onclick` HTML deve usar aspas simples e `escapeHtml(String(id))`.
2. **CRUD Completo de Compras:**
   - **Create:** `salvarCompraCartao()`, `addGasto()` (origem cartão) e `confirmarLancamentoCupomFiscal()` devem gerar estritamente o mesmo schema canônico (`val`, `data`, `cat`, `parcelaNum`, `totalParcelas`, `mesFatura`, `grupoId`).
   - **Read:** `calcularFaturaMes()` e `abrirFaturaCartao()` operam na competência `faturaMesCompetencia || mesAtual`.
   - **Update:** Introduzir `abrirModalCompraCartao(cartaoId, compraId)` com `#cc-edit-id` e suporte em `salvarCompraCartao()` para edição de compra avulsa, parcela única ou grupo futuro (`parcelado`/`assinatura`), recalculando valores em centavos inteiros, `mesFatura` via `calcularMesFaturaCompra()` e reconciliando faturas de origem e destino.
   - **Delete:** `excluirCompraCartao()` com comparação por `String()` e limpeza/reconciliação da fatura via `reconciliarRegistroFatura(cartaoId, mesYM)`. `excluirCartao()` com limpeza em cascata de compras e faturas não negativadas do cartão removido.
3. **Eliminação de Dupla Contagem e Duplo Escaping:**
   - `addGasto()` com `ehGastoCartao === true` grava exclusivamente em `S.comprasCartao` (alinhado ao ADR-001), e `gastosPrevistosDoMes()`/`gastosInadimplentesDoMes()`/`calcularTop10GastosDoMes()` ignoram registros legados espelhados em `S.gastos` (`origemPagamento === 'cartao'` ou `cartaoId && !isFaturaCartao`).
   - Remover `escapeHtml()` da camada de persistência (`salvarCartao`, `salvarCompraCartao`, `confirmarImportarFaturaModal`), mantendo-o apenas na camada de renderização HTML.

---

## 3. Consequências e Custos de Reversão

- **Positivas:** Código da família único em todo o app; diagnóstico imediato caso falte publicar `firestore.rules`; atualização garantida no PWA mobile sem deslogar o casal; fim da dupla contagem e CRUD integral de cartões e compras.
- **Riscos e Mitigações:**
  - *Teste legado em `test_auth_sync_familia.js` (L1024-1030):* Como o teste assertava `S.gastos.length === 1` junto com `S.comprasCartao.length === 1` e também falhava por data fixa `2026-10` frente à regra de 60 dias em `2026-12`, os testes da seção 10 devem ser atualizados junto com a entrega pelo `dev-fullstack` e auditados pelo `qa-seguranca`.
- **Custo de Reversão:** Baixo. Todas as alterações são incrementais no frontend estático (`app.js`, `index.html`, `sw.js`) e retrocompatíveis com os documentos já gravados no Firestore.
