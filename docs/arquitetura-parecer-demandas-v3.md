# Parecer Técnico de Arquitetura & Benchmark de Mercado (v3)

**Projeto:** Do Negativo ao Milhão — Super-App Familiar  
**Autora:** Maia — Arquiteta de Software e Dados (Time Stella)  
**Data:** 01/12/2026  
**ADR Associado:** `docs/adr/ADR-007-unificacao-familia-pwa-network-first-crud-cartoes.md`  
**Público-Alvo:** `stella` (Tech Lead), `dev-fullstack`, `qa-seguranca`, `devops` e Usuário (Alexsander)

---

## 1. Unificação do Código da Família (Configurações vs Perfil) e Erro de Permissão Firestore

### 1.1 Diagnóstico das Inconsistências no Código Atual
| Local / Função | Arquivo & Linha | Comportamento Atual (Bug) |
|---|---|---|
| Orçamento > Configurações (`#familia-status`, `#familia-id`) | `index.html` L1413-1418<br>`app.js` L7442-7445 | `updateFamiliaStatus()` escreve `familiaId \|\| 'familia-alex-gabi'` em `#familia-status`, expondo o ID técnico (`familia-alex-gabi` ou UID) em vez do código compartilhável. `renderConfig()` não preenche nem sincroniza `#familia-id`. |
| Perfil > Código da Família (`#m-convite-circulo`) | `app.js` L7885-7903<br>`app.js` L1289-1324 | `abrirModalConviteCirculo()` chama `gerarConviteCirculo()` -> `gerarCodigoFamilia()` **toda vez que o modal é aberto**, gerando um novo `FAM-XXXXXX` aleatório e invalidando visualmente o anterior. |
| `gerarCodigoFamilia()` | `app.js` L1304-1311 | Executa `fbDb.collection('codigosFamilia').doc(codigo).set(...)` sem `await` e apenas loga no `console.error` em caso de falha. Se falhar por `permission-denied`, exibe um código "fantasma" que não existe na nuvem. |
| `entrarComCodigoFamilia()` | `app.js` L8182-8216 | Nos `try/catch` de busca (`codigosFamilia` e `usuarios`), erros `permission-denied` viram `console.warn` e caem em `"Código ou ID da família não encontrado"`. Quando a leitura passa e falha em `transaction.get()` (L8277), exibe erro técnico cru: `Missing or insufficient permissions`. |
| `#sec-familia` (`#fam-codigo-conectado`) | `index.html` L1140 | Possui texto hardcoded `familia-alex-gabi`, nunca atualizado por `updateFamiliaStatus()` ou `renderMinhaFamilia()`. |

### 1.2 Causa Raiz do Erro no GitHub Pages (`FAM-BYF5F1`)
O projeto é servido via **GitHub Pages** (arquivos estáticos). Alterar `firestore.rules` no repositório GitHub **não publica** as regras nos servidores do Google/Firebase. O projeto Firebase `controle-de-despesas-8bd81` (`app.js` L5932) continua aplicando as regras anteriores até que o administrador publique o `firestore.rules` no Firebase Console ou via CLI (`firebase deploy --only firestore:rules`).

### 1.3 Modelo de Dados Canônico e Contratos para `dev-fullstack`

#### Estado `S` e Coleções Firestore
```typescript
// Campo adicionado ao estado S (usuarios/{familiaId})
interface StateFamiliaUnificada {
  codigoFamilia: string;          // Código estável e compartilhável: "FAM-XXXXXX"
  codigoFamiliaExpiraEm: string;  // ISO string (opcional se permanente, ou renovável)
  circulos: Array<{
    id: string;
    nome: string;
    codigoConvite: string;        // SEMPRE espelha S.codigoFamilia no círculo ativo
    expiraEm: string;
    criadoEm: string;
  }>;
}
```
- **Regra de retrocompatibilidade em `loadState()` e `loadFromCloud()`:**
  - Se `S.codigoFamilia` estiver vazio, mas o círculo ativo tiver `codigoConvite` válido (não vazio e diferente de `'FAM-INICIO'`), promove `S.codigoFamilia = circulo.codigoConvite`.
  - Se ambos estiverem vazios ou `'FAM-INICIO'`, ao inicializar/abrir o modal ou salvar família logado, gera um código único e o persiste simultaneamente em `usuarios/{familiaId}.codigoFamilia` e `codigosFamilia/{codigo}`.

#### Contrato das Funções
1. **`obterInfoCodigoFamiliaAtual()`** *(nova função pura)*:
   - Retorna:
     ```javascript
     {
       familiaId: docId(),                      // ID técnico do doc em usuarios/{id}
       codigo: codigoValidoOuDocId,             // Preferência: S.codigoFamilia > circulo.codigoConvite válido > docId()
       temCodigoCurto: boolean,                 // true se formato FAM-XXXXXX
       expiraEm: string | ''
     }
     ```
2. **`garantirCodigoFamiliaSincronizado(forcarNovo = false)`** *(evolução de `gerarCodigoFamilia`)*:
   - Se `forcarNovo === false` e já existir `S.codigoFamilia` válido (não expirado e diferente de `'FAM-INICIO'`), **reutiliza o mesmo código** (garantindo apenas via `set(..., { merge: true })` que `codigosFamilia/{codigo}` aponta para `docId()`).
   - Se `forcarNovo === true` (clique explícito em **"🔄 Gerar Novo Código"**) ou não houver código ativo: gera `FAM-XXXXXX`, atualiza `S.codigoFamilia`, `circulo.codigoConvite` e grava **com `await`** em `codigosFamilia/{codigo}`:
     ```javascript
     { familiaId: docId(), criadoPor: uid, expiraEm, criadoEm, ativo: true }
     ```
   - **Nota:** Manter `gerarCodigoFamilia(circuloId, papelProposto, opcoes)` gerando novo código por padrão quando chamada diretamente (para preservar o teste existente em `test_auth_sync_familia.js` L484), enquanto `abrirModalConviteCirculo()` usa `garantirCodigoFamiliaSincronizado(false)`.
   - Se a gravação em `codigosFamilia` retornar `permission-denied`, acionar `tratarErroPermissaoFirestore(err, 'gerar_codigo')` e **alertar** que o código ficou apenas local até a publicação das regras.
3. **`updateFamiliaStatus()`** *(unificação de UI)*:
   - Atualiza **todos** os seletores em sincronia usando `obterInfoCodigoFamiliaAtual()`:
     - `#familia-status` (Configurações): exibe `FAM-XXXXXX` (e subtexto ou tooltip com `Base: {familiaId}`).
     - `#familia-id` (Configurações): `placeholder="Ex: FAM-AB12CD ou ID da família"`; não deve exibir lixo desatualizado; opcionalmente mostrar badge/botão `📋 Copiar meu código` e `🔑 Gerenciar / Gerar Código` ao lado para abrir `#m-convite-circulo` ou copiar direto.
     - `#fam-codigo-tag`, `#fam-codigo-conectado` (`#sec-familia`), `#familia-codigo-convite-card`, `#cv-codigo-txt` (`#m-convite-circulo`): todos mostram o **exato mesmo `codigo`**.
     - `#perfil-circulo-nome` (`#m-perfil-conta`) e `#perfil-status-nuvem`: exibem `{codigo}` + `(Base: {familiaId})`.
4. **`salvarFamiliaId()` & `entrarComCodigoFamilia(codigoInput)`**:
   - `salvarFamiliaId()` continua delegando para `entrarComCodigoFamilia(v)`.
   - **Tratamento estrito de erros em `entrarComCodigoFamilia()`:**
     - Nos `try/catch` das consultas a `codigosFamilia/{codigoUpper}` e `usuarios/{codigoRaw}`, verificar `isFirestorePermissionError(err)`:
       - Se for erro de permissão (`err.code === 'permission-denied'` ou mensagem contendo `Missing or insufficient permissions`), **interromper o fluxo imediatamente** (não mascarar como *"Código não encontrado"*) e chamar `tratarErroPermissaoFirestore(err, 'entrar_familia')`.
     - Após o merge bem-sucedido (`mesclarDadosFamilia`), garantir que `S.codigoFamilia` local receba `dadosFinais.codigoFamilia` do documento de destino e atualizar `dnm_familia_id` e `updateFamiliaStatus()`.
5. **`tratarErroPermissaoFirestore(err, contexto)`**:
   - Exibe mensagem clara e acionável (preferencialmente em modal informativo `#m-aviso-firestore` ou alerta estruturado), contendo:
     1. **Diagnóstico:** *"Permissão bloqueada pelo Firebase Firestore (`permission-denied`)."*
     2. **Por que aconteceu:** *"As regras locais de `firestore.rules` ainda não foram publicadas no Firebase Console deste projeto (`controle-de-despesas-8bd81`)."*
     3. **Passo a passo de correção para o Admin:**
        - Abrir **Firebase Console** → Projeto `controle-de-despesas-8bd81` → **Firestore Database** → aba **Rules (Regras)**.
        - Colar o conteúdo de `firestore.rules` do repositório e clicar em **Publish (Publicar)** (ou rodar `firebase deploy --only firestore:rules`).
6. **Hardening imediato em `firestore.rules`:**
   - Alterar `match /contas/{uid}` para `allow read, write: if estaAutenticado() && request.auth.uid == uid;` (100% compatível com todas as chamadas de `app.js`, que só acessam `contas/{user.uid}`).
   - Manter `codigosFamilia/{codigo}` e `usuarios/{familiaId}` com `allow read, write: if estaAutenticado();` conforme ADR-006 (necessário enquanto o ingresso/merge ocorrer direto no cliente sem Cloud Functions).
   - ⚠️ **Ação operacional obrigatória (`devops` / Alex):** Publicar `firestore.rules` no Firebase Console após o merge.

---

## 2. Botão de Refresh + Correção de Cache PWA (`sw.js`)

### 2.1 Estratégia de Cache no `sw.js` (`CACHE_NAME = 'dnm-v3'`)

| Tipo de Recurso | Critério de Match no `fetch` | Estratégia | Fallback Offline |
|---|---|---|---|
| Não-GET (POST, PUT, etc.) | `req.method !== 'GET'` | Pass-through (não intercepta) | — |
| APIs Dinâmicas / SDKs externos | `url.origin !== self.location.origin` (ex.: `googleapis.com`, `firebaseio.com`, `gstatic.com`, `cdn.jsdelivr.net`) | **Não interceptar** (pass-through direto à rede para nunca corromper Auth/Firestore/Gemini) | — |
| **App Shell Crítico** | `req.mode === 'navigate'` ou pathname terminado em `/`, `/index.html`, `/app.js`, `/sw.js`, `/manifest.json` | **Network-First** (`fetch(req, { cache: 'no-cache' })` e grava no `dnm-v3` se `res.ok`, exceto `sw.js`) | `caches.match(req, { ignoreSearch: true })` → fallback `./index.html` ou `./` |
| Assets Estáticos Locais | `./icons/*`, imagens locais da mesma origem | **Stale-While-Revalidate** ou Cache-First com atualização em background | `caches.match(req)` |

#### Contratos Obrigatórios no `sw.js`
1. `install`: pré-cacheia `./`, `./index.html`, `./app.js`, `./manifest.json` e chama `self.skipWaiting()`.
2. `activate`: remove todos os caches diferentes de `CACHE_NAME` (eliminando `dnm-v2`) e chama `self.clients.claim()`.
3. `message`: escuta `{ type: 'SKIP_WAITING' }` -> `self.skipWaiting()`.

#### Registro do Service Worker em `app.js`
```javascript
navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
```
- O parâmetro `{ updateViaCache: 'none' }` é fundamental no GitHub Pages para impedir que o navegador respeite `max-age=600` no próprio `sw.js`.
- Opcionalmente escutar `registration.addEventListener('updatefound', ...)` para exibir um toast discreto *"Nova versão disponível! Toque em 🔄 para atualizar."* quando um novo SW entrar em estado `installed`.

### 2.2 Fluxo do Botão `🔄 Atualizar` no Cabeçalho (`atualizarAppCompleto()`)

#### Posição no HTML (`index.html`)
Dentro de `#header-top-bar > .top-bar-actions` (L790):
```html
<button type="button" class="icon-btn-circle" id="btn-header-refresh" onclick="atualizarAppCompleto()" title="Sincronizar nuvem e atualizar app">
  <span id="refresh-icon">🔄</span>
</button>
```
*Nota de responsividade mobile (360px):* Garantir `min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;` no `#top-circulo-nome` dentro de `#btn-circulo-selector` para que os 5 botões de `.top-bar-actions` nunca quebrem o header em telas estreitas.

#### Fluxo Sequencial de `atualizarAppCompleto()` (Zero Perda de Login)
1. **Guard de reentrância & UI:** Evita duplo clique (`if (atualizacaoEmAndamento) return;`), aplica classe CSS de rotação no `#refresh-icon` e exibe toast `"Sincronizando dados e buscando atualizações..."`.
2. **Passo 1 — Flush + Pull da Nuvem (Firestore):**
   - Se houver `saveTimer` pendente, cancelar o timer e executar **push imediato** (`set(dataToSync, { merge: true })`) para não perder edições feitas nos últimos 1,5s.
   - Se online e `fbDb` disponível, executar `await loadFromCloud()` garantindo leitura atualizada do servidor (`docRef.get({ source: 'server' }).catch(() => docRef.get())`), preservando `S.membroAtivoId` e `apiKey` local e salvando `S` em `localStorage['dnm_data']`.
   - Re-renderizar a tela (`render()`).
3. **Passo 2 — Checagem de Conectividade Real antes de mexer no Cache:**
   - Testar conectividade real com `fetch('./manifest.json?t=' + Date.now(), { cache: 'no-store' })`.
   - **Se estiver offline ou o fetch falhar:** **NÃO** apagar o `CacheStorage`! Avisar em toast: `"Modo offline: dados locais preservados. Conecte-se à internet para atualizar a versão do app."` e encerrar com segurança.
4. **Passo 3 — Limpeza Segura de Cache + Update do Service Worker:**
   - **⚠️ REGRA INVIOLÁVEL DE SESSÃO:** **NUNCA** limpar `localStorage` (`dnm_sessao_ativa`, `dnm_familia_id`, `dnm_meu_membro_id`, `dnm_data`, `dnm_key`), **NUNCA** chamar `sessionStorage.clear()`, **NUNCA** chamar `firebase.auth().signOut()` e **NUNCA** apagar o `IndexedDB` (`firebaseLocalStorageDb`). O login do Firebase Auth e os vínculos locais permanecem 100% intactos!
   - Executar exclusivamente:
     - Limpeza da `CacheStorage API`: `const keys = await caches.keys(); await Promise.all(keys.map(k => caches.delete(k)));`
     - Atualização do SW:
       ```javascript
       if ('serviceWorker' in navigator) {
         const regs = await navigator.serviceWorker.getRegistrations();
         for (const reg of regs) {
           await reg.update().catch(() => {});
           if (reg.waiting) reg.waiting.postMessage({ type: 'SKIP_WAITING' });
         }
       }
       ```
5. **Passo 4 — Reload Limpo:**
   - Aguardar ~250ms para conclusão de `SKIP_WAITING` (ou `controllerchange` com timeout de 1500ms) e executar `window.location.reload()`.
   - Após o reload, `init()` + `firebase.auth().onAuthStateChanged` restauram o usuário autenticado automaticamente sem abrir `#tela-login`.

---

## 3. CRUD Completo e Confiável de Cartões e Compras

### 3.1 Inventário Completo de Lacunas e Bugs Atuais
1. **IDs String vs Number (Quebra Silenciosa na UI):**
   - `excluirCompraCartao(compraId)` (`app.js` L10405, L10425) e `cancelarAssinaturaCartao(compraId)` (`app.js` L10365) comparam `c.id === compraId` usando igualdade estrita, mas a UI (`app.js` L9928, L9942) passa `String(c.id)`! Compras criadas pelo modal têm `id` numérico (`Date.now() + ...`), logo **excluir compra ou cancelar assinatura pelo modal de fatura falha silenciosamente** (`compra === undefined`).
   - `atualizarPreviewCompraModal()` (`app.js` L10060) usa `parseInt(elCartaoId.value, 10)`, convertendo IDs alfanuméricos como `'agi'` em `NaN`.
   - `renderGastos()` (`app.js` L12857, L12952, L13012), `confirmarLancamentoCupomFiscal()` (`app.js` L14944) e `detectarAssinaturasEContasFixas()` (`app.js` L19716) usam `===` em `cartaoId` e/ou interpolam `abrirFaturaCartao(${c.id})` sem aspas.
2. **Falta de Edição (Update) de Compras no Cartão:**
   - `#m-fatura-cartao` lista compras apenas com `×` (excluir), sem ação de editar (`✏️`).
   - `#m-compra-cartao` não possui `#cc-edit-id` nem lógica de edição (para avulsa, parcela isolada ou grupo de parcelas/assinatura).
3. **Competência Errada ao Reabrir Fatura + Falta de Reconciliação na Exclusão:**
   - `salvarCompraCartao()`, `excluirCompraCartao()` e `cancelarAssinaturaCartao()` chamam `abrirFaturaCartao(cartaoId, mesAtual)` ignorando `faturaMesCompetencia` (se o usuário estiver vendo a fatura de um mês futuro/anterior ou se a compra caiu após o fechamento, perde a competência ativa).
   - `excluirCompraCartao()` não chama `reconciliarRegistroFatura()` (evolução de `verificarEReabrirFatura()`), deixando `S.faturasCartao` com `valorTotal` e `saldoRestante` dessincronizados.
4. **Dupla Contagem em `addGasto()` com Cartão & Schema Quebrado no Scanner de Cupom:**
   - `addGasto()` (`app.js` L11270-11395) grava simultaneamente em `S.gastos` e `S.comprasCartao` quando o pagamento é cartão. `calcTotais()` (`app.js` L11787-11830), `calcularStatusTetosCategorias()` (`app.js` L19533) e `calcularTop10GastosDoMes()` (`app.js` L15963) somam ambos, duplicando o valor!
   - `confirmarLancamentoCupomFiscal()` (`app.js` L14949-14963) cria `compraCartaoCriada` com chaves erradas (`valorParcela`, `dataCompra`, `categoria`, `parcelas`, `parcelaAtual`) que `calcularFaturaMes()` ignora (`Number(c.val) || 0 === 0`).
5. **Duplo Escaping na Persistência:**
   - `salvarCartao()` (L9214), `salvarCompraCartao()` (L10225, L10283, L10326) e `confirmarImportarFaturaModal()` (L15733) gravam `escapeHtml(...)` no estado `S`, e a renderização aplica `escapeHtml(...)` novamente (`&` vira `&amp;` nos inputs de edição).
6. **Dados Órfãos na Exclusão do Cartão:**
   - `excluirCartao()` (`app.js` L9377) remove de `S.cartoes`, mas deixa registros órfãos em `S.comprasCartao`, `S.faturasCartao` e `S.gastos`.

### 3.2 Modelo de Dados Canônico (Cartões, Compras e Faturas)

> **Regra de Precisão Monetária:** Toda soma, divisão de parcelas, cálculo de limite e cálculo de juros do rotativo deve operar em **centavos inteiros (`Math.round(val * 100)`)**, convertendo para reais com 2 casas (`centavos / 100`) apenas na persistência do campo e formatação UI.

```typescript
interface CartaoCredito {
  id: string | number;            // Sempre comparado via String(a) === String(b)
  nome: string;                   // Texto plano (sem HTML-escaping na persistência)
  titular: string;                // Texto plano
  taxaRotativo: number;           // >= 0 (% a.m., 2 casas)
  diaVencimento: number;          // Inteiro 1..31
  diaFechamento: number;          // Inteiro 1..31 (default: Math.max(1, diaVencimento - 7))
  limiteTotal: number;            // >= 0 (em reais com 2 casas)
  anuidade: {
    possui: boolean;
    parcelas: number;             // 1..12
    valorParcela: number;
    valorTotal: number;
    mesInicio: string;            // "YYYY-MM"
  };
  cor: string;
  ativo: boolean;
  negativado?: boolean;
  dataNegativacao?: string;
}

interface CompraCartao {
  id: string | number;            // Sempre comparado via String(a) === String(b)
  cartaoId: string | number;      // FK -> CartaoCredito.id
  desc: string;                   // Texto plano (ex.: "Geladeira (1/10)")
  descOriginal?: string;          // Descrição base sem sufixo (ex.: "Geladeira")
  val: number;                    // Valor desta parcela/cobrança (2 casas)
  valTotal: number;               // Valor total da compra (2 casas)
  cat: string;                    // ID da categoria (S.categoriasGastos)
  data: string;                   // "YYYY-MM-DD" (para parcelas/recorrentes, mês ajustado)
  dataCompraOriginal?: string;    // "YYYY-MM-DD" original da compra
  mesFatura: string;              // "YYYY-MM" calculado via calcularMesFaturaCompra()
  titular: string;
  parcelado: boolean;
  parcelaNum: number;             // 1..N
  totalParcelas: number;          // >= 1
  recorrente?: boolean;
  assinatura?: boolean;
  mesNum?: number;
  totalMeses?: number;
  grupoId: string;                // "cc_..." para parceladas, "crec_..." para assinaturas, "" para avulsas
  adiantada?: boolean;
  mesFaturaOriginal?: string;
  canceladaAssinatura: boolean;
  canceladaNegativacao: boolean;
  cupomFiscalId?: string;
  hashCupom?: string;
}
```

### 3.3 Contratos de Operação CRUD

#### A. CRUD de Cartões (`#m-cartao`)
- **Create / Update (`abrirModalCartao(cartaoId)` / `salvarCartao()`):**
  - Validações obrigatórias: `nome` não vazio, `taxaRotativo >= 0`, `diaVencimento` entre 1 e 31, `diaFechamento` entre 1 e 31, `limiteTotal >= 0`; se `anuidade.possui`, `parcelas` 1..12 e `valorParcela > 0`.
  - Texto salvo em plano limpo (usar `unescapeHtml` ao preencher modal caso haja dados legados escapados).
  - Na edição, se `diaFechamento` ou `diaVencimento` mudar, manter `mesFatura` de compras históricas já gravadas (ADR-003), permitindo exibir aviso informativo de que a nova regra vale para novos lançamentos (ou opção explícita de recalcular compras futuras não pagas).
  - Ao salvar após edição a partir de `#m-fatura-cartao`, atualizar o cabeçalho/subinfo de `#m-fatura-cartao` se estiver aberto.
- **Delete (`excluirCartao(id)`):**
  - Comparar `String(x.id) === String(id)`.
  - Contar compras vinculadas (`S.comprasCartao`) e informar no `confirm()`: *"Deseja remover o cartão X e suas N compra(s) lançada(s)?"*.
  - Remover de `S.cartoes`, remover compras do cartão em `S.comprasCartao`, remover faturas em aberto/pagas em `S.faturasCartao` (`String(f.cartaoId) === String(id)`) e eventuais espelhos em `S.gastos` (`String(g.cartaoId) === String(id) && !g.isFaturaCartao`).
  - Se houver dívida negativada em `S.dividas` com `String(d.origemCartaoId) === String(id)`, preservar a dívida (histórico de passivo), ou remover apenas vínculo se ainda não houver acordo/quitação conforme confirmação.

#### B. CRUD de Compras no Cartão (`#m-compra-cartao` e `#m-fatura-cartao`)
- **Create (`abrirModalCompraCartao(cartaoId)` / `salvarCompraCartao()`):**
  - Suporta seleção de cartão (caso o usuário queira trocar o cartão dentro do modal, adicionar `<select id="cc-cartao-select">` opcional sincronizado com `#cc-cartao-id`), à vista, parcelado (2..48x com resto de centavos na última parcela) e assinatura recorrente (`crec_`).
  - Calcula `mesFaturaBase = calcularMesFaturaCompra(data, diaFechamento, diaVencimento)` e `mesFatura = adicionarMesesYM(mesFaturaBase, i - 1)`.
  - **Bloqueio de segurança:** Se a fatura da competência destino estiver marcada como `negativada || migradoDivida`, alertar e bloquear lançamento nessa competência.
  - **Unificação de entrada via `addGasto()` e Scanner de Cupom:**
    - `addGasto()` com `ehGastoCartao === true`: gravar **exclusivamente** em `S.comprasCartao` (sem duplicar em `S.gastos`), chamando `reconciliarRegistroFatura()`. E por segurança retroativa, `gastosPrevistosDoMes()`, `gastosInadimplentesDoMes()`, `calcTotais()`, `calcularStatusTetosCategorias()` e `calcularTop10GastosDoMes()` devem filtrar fora registros legados em `S.gastos` onde `g.origemPagamento === 'cartao' || (g.cartaoId && !g.isFaturaCartao)`.
    - `confirmarLancamentoCupomFiscal()` (L14944): buscar cartão via `String(c.id) === String(cartaoIdFinal)` e gravar `val`, `valTotal`, `data`, `cat`, `parcelado: false`, `parcelaNum: 1`, `totalParcelas: 1`, `canceladaAssinatura: false`, `canceladaNegativacao: false`, `grupoId: ''`.
- **Read (`renderCartoesTopo()`, `abrirFaturaCartao(cartaoId, mesYM)`):**
  - Todas as chamadas HTML usam `abrirFaturaCartao('${escapeHtml(String(c.id))}')`.
  - A lista de itens em `#fatura-itens-lista` renderiza botões `✏️` (`abrirModalCompraCartao('${cid}', '${cidCompra}')`) e `×` (`excluirCompraCartao('${cidCompra}')`).
- **Update (`abrirModalCompraCartao(cartaoId, compraId)` + `salvarCompraCartao()`):**
  - `#m-compra-cartao` recebe `<input type="hidden" id="cc-edit-id" value="">` e bloco de escopo de edição `#cc-bloco-escopo-edicao` (visível apenas quando editar compra com `grupoId` parcelado/assinatura):
    - Opção `'esta'`: Edita **apenas esta parcela/cobrança** (`desc`, `val`, `cat`, `data`, `cartaoId`). Recalcula `mesFatura` se `data` ou `cartaoId` mudou; reconcilia a fatura antiga (`cartaoAntigo, mesFaturaAntigo`) e a fatura nova (`cartaoNovo, mesFaturaNovo`).
    - Opção `'grupo_futuro'` (ou `'todas'`): Atualiza descrição base, categoria, cartão e **recalcula os valores** das parcelas do grupo (em centavos inteiros) e competências sequenciais se a data base/cartão mudar; reconcilia todas as competências afetadas.
  - Na edição de compra já existente, não permitir conversão improvisada de avulsa ↔ parcelada sem recriação explícita do grupo (ou manter os checkboxes desabilitados/informativos no modo edição simples, ou recriar o grupo atomicamente caso solicitado). *Recomendação para `dev-fullstack`:* No modo edição, permitir alterar `cartaoId`, `desc`, `val`, `cat`, `data` (com seletor de escopo `"Apenas esta"` vs `"Todas as parcelas do grupo"` quando `grupoId` existir), mantendo a UX simples e 100% determinística!
- **Delete (`excluirCompraCartao(compraId, excluirTodasParam)`):**
  - Buscar via `String(x.id) === String(compraId)`.
  - Se parcelado ou assinatura com `grupoId`, perguntar de forma clara: excluir apenas esta parcela/mês, ou todas as parcelas/grupo (ou futuras).
  - Após remover de `S.comprasCartao`, identificar todas as combinações `(cartaoId, mesFatura)` afetadas e chamar `reconciliarRegistroFatura(cartaoId, mesFatura)` para cada uma.
  - Reabrir `#m-fatura-cartao` preservando **`faturaMesCompetencia || mesAtual`** (nunca resetar arbitrariamente para `mesAtual`!).

#### C. Contrato da Função `reconciliarRegistroFatura(cartaoId, mesYM)`
Substitui/evolui `verificarEReabrirFatura()` para ser chamada após **Create, Update, Delete e Antecipação**:
1. Localiza `fatReg` em `S.faturasCartao` (`String(f.cartaoId) === cid && f.mes === ym`). Se não existir registro pago/parcial, retorna sem criar registro desnecessário.
2. Calcula `novoTotal = calcularFaturaMes(cid, ym).valorTotalFatura` (em centavos inteiros).
3. `valorPago = Number(fatReg.valorPago) || 0`.
4. `saldoPendente = Math.max(0, (Math.round(novoTotal * 100) - Math.round(valorPago * 100)) / 100)`.
5. Atualiza `fatReg.valorTotal = novoTotal`, `fatReg.saldoRestante = saldoPendente`:
   - Se `novoTotal === 0 && valorPago === 0`: remove o registro vazio de `S.faturasCartao`.
   - Else if `saldoPendente <= 0`: `fatReg.pago = true; fatReg.pagoParcial = false;`.
   - Else (`saldoPendente > 0`): `fatReg.pago = false; fatReg.pagoParcial = valorPago > 0;`.

---

## 4. Benchmark de Mercado e Sugestões de Melhorias (Pierre, Organizze, Mobills, YNAB)

### 4.1 Radiografia do App Atual vs Referências de Mercado

| Dimensão | O que o App já faz Muito Bem | Referência de Mercado (Líderes) | Principal Lacuna Hoje |
|---|---|---|---|
| **IA Conversacional & Ação** | Agente Norte 2.0 lê contexto da família, gera resumo semanal, cria eventos/itens de lista, lê cupons/faturas/extratos (Gemini). | **Pierre**: Registro de gastos por texto/áudio natural em 1 frase (*"gastei 48 no mercado no Nubank"*), alertas proativos e simulações *"posso comprar isso?"*. | Agente Norte ainda não cria **gastos/compras de cartão** diretamente por linguagem natural nem responde *"posso gastar X hoje?"* considerando fatura aberta + caixa real + tetos. |
| **Metodologia de Orçamento** | Painel Verdinho (Caixa Real), Tetos por categoria (80%/100%), Ciclo salarial (dia 1..28), VA/VR com cota diária. | **YNAB**: Envelopes / Zero-Based Budgeting (*"cada real com um trabalho"*), **Age of Money** (dias de fôlego financeiro), metas com aporte mensal sugerido. | Falta visibilidade de **"Quanto sobra por dia até o próximo pagamento"** para o Salário (já existe só para VA/VR!) e vínculo de "Meta mensal necessária" nas metas familiares. |
| **Contas, Transferências & Conciliação** | Faturas consolidadas, abatimento avulso, rotativo, VA/VR separados. | **Organizze / Mobills**: Múltiplas contas (Nubank, Inter, Dinheiro), Transferência entre contas sem inflar gastos, Importação OFX/CSV e Reconciliação bancária. | Todo dinheiro não-VA/VR cai num "bolo único" sem saldo por conta bancária; importação de extrato só via OCR de imagem/PDF (sem CSV/OFX local). |
| **Cartões & Previsibilidade** | Melhor dia de compra, limite comprometido, antecipação, regra 60 dias, assinaturas. | **Mobills / Pierre**: Projeção futura de faturas (próximos 6 meses empilhados), alerta de aumento em assinatura, fechamento em tempo real vs vencimento. | Falta gráfico/linha do tempo de **"Faturas Futuras (próximos 6 meses)"** mostrando parcelas já comprometidas antes do mês chegar. |
| **Offline, Multi-usuário & Segurança** | PWA + Firestore tempo real + papéis (admin/membro/criança). | Apps modernos: Fila de sync offline visível, histórico de quem lançou cada item, privacidade rápida (olho para esconder valores na tela inteira). | `ocultarValores` existe só para notificações; não há modo "Olho/Privacidade" na home/orçamento nem indicador claro de status online/pendente. |

---

### 4.2 Roadmap Estruturado de Melhorias de Alto Valor (Priorizado)

> **Premissa Arquitetural:** Todas as sugestões **P0, P1 e P2** são 100% viáveis no frontend estático atual (GitHub Pages + Firestore + Gemini API), sem exigir infraestrutura paga. Apenas o item **P3 (Open Finance automático)** exige backend regulado.

#### Prioridade P0 — Alto Impacto com Baixo Esforço (Aproveitando o Motor Existente)
1. **Lançamento Financeiro por Linguagem Natural no Agente Norte (Estilo Pierre):**
   - Permitir que o usuário digite ou dite (via Web Speech API nativa do browser): *"Passei 89,90 no Uber no cartão Nubank"* ou *"Paguei 250 de luz no Pix"*.
   - Gemini (ou parser determinístico + fallback Gemini JSON) extrai `{ tipo, desc, val, cat, origem, cartaoNome, parcelas, data }`, mostra **card de confirmação de 1 toque** no chat e grava diretamente em `S.gastos` ou `S.comprasCartao`.
2. **Termômetro "Posso Comprar?" + Cota Diária do Salário (Estilo Pierre + YNAB):**
   - Já existe cota diária para VA/VR (`calcularMetricasCarteiraBeneficio`). Replicar o conceito para o **Salário/Caixa Real**: `Saldo em Caixa Real Livre (descontando contas pendentes do mês) ÷ Dias restantes até o próximo diaInicioCiclo`.
   - Chip rápido no Agente Norte: **"🤔 Posso fazer uma compra de R$ X?"** — simula impacto no Caixa Real, no teto da categoria, no limite do cartão e na projeção de sobra do mês.
3. **Visão de Faturas Futuras Comprometidas (Próximos 6 Meses) — (Estilo Mobills/Organizze):**
   - Card/gráfico simples na aba Gastos/Cartões somando parcelas já existentes + assinaturas + anuidades por mês (`mesAtual` até `+5 meses`). Responde na hora *"quanto do meu salário dos próximos meses já está comprometido no cartão?"*.
4. **Botão "Modo Discrição" Global (`👁️` no Header) — (Estilo Nubank/Organizze):**
   - Estender `preferenciasNotificacao.ocultarValores` para mascarar os valores em `R$ •••••` em `#sec-resumo`, `#sec-gastos`, `#sec-dividas` e `#sec-metas` com um clique no cabeçalho (ótimo para usar o app em público/transporte).

#### Prioridade P1 — Alto Impacto na Retenção & Controle Familiar
5. **Importador Local de Extrato CSV/OFX (Sem gastar cota de IA) — (Estilo Organizze/Mobills):**
   - Parser puro em JavaScript para arquivos `.ofx` (XML bancário padrão Itaú, Nubank, Bradesco, Inter, Banco do Brasil) e `.csv` do Nubank/Inter, reaproveitando o modal já existente `#m-preview-importar-extrato` e `#m-preview-importar-fatura` com detecção de duplicidade por hash `(data + valor + desc)`.
6. **Alertas Proativos de Anomalias & Variação de Fatura (Estilo Pierre):**
   - Rotina pura (zero custo de API) executada no `render()` / `processarAlertasInteligentes()`:
     - *"Sua fatura do Nubank está 32% maior que a média dos últimos 3 meses."*
     - *"Assinatura X subiu de R$ 39,90 para R$ 55,90 neste mês."*
     - *"Falta 5 dias para vencer o cartão Y (R$ 1.240,00)."*
7. **Múltiplas Contas Bancárias & Transferência entre Contas (Estilo Organizze):**
   - Evoluir de "Caixa único" para `S.contasBancarias` (ex.: Conta Salário, Reserva Nubank, Dinheiro Vivo), garantindo que transferências entre contas próprias **não** sejam contabilizadas como receita nem gasto, e permitindo bater saldo real do banco (Reconciliação YNAB).
8. **Indicador de "Dias de Fôlego Financeiro" (Age of Money — Estilo YNAB) + Meta de Aporte Mensal:**
   - Exibir indicador educativo no Resumo mostrando quantos dias a família sobreviveria com o caixa + reserva atual frente à média de gastos essenciais, e calcular automaticamente nas Metas (`S.metasFamilia`) quanto guardar por mês (`(valorAlvo - valorAtual) / mesesAtePrazo`).

#### Prioridade P2 — Experiência Conversacional & Colaboração Familiar
9. **Auditoria Simples por Membro ("Quem lançou o quê" + Filtros de Família):**
   - Gravar `criadoPorUid` e `criadoPorNome` em gastos/compras/receitas, exibindo avatar mini do autor e permitindo dividir despesas fixas proporcionalmente à renda de cada membro (ex.: 60% Alex / 40% Gabi).
10. **Atalhos PWA + Notificações de Lembrete (Web Notifications / Badging API):**
    - `shortcuts` no `manifest.json` (ex.: *"Novo Gasto"*, *"Ler Cupom"*, *"Agente Norte"*) para segurar o ícone do app no Android/iOS e abrir direto na ação.

#### Prioridade P3 — Evolução Arquitetural Futura (Exige Backend)
11. **Open Finance Brasil (Pluggy / Belvo) — ⚠️ Requer Backend:**
    - Conexão bancária automática (como no Pierre) **não pode** ser feita diretamente no navegador/GitHub Pages porque envolve `client_secret`, webhooks e credenciais reguladas. Caso o time decida evoluir no futuro, exigirá backend (ex.: Supabase Edge Functions já previstas na `docs/arquitetura-upgrade-familiar-v2.md` ou Firebase Cloud Functions) atuando como proxy autenticado.

---

## 5. Checklist de Não-Regressão (Portão Obrigatório para `dev-fullstack` e `qa-seguranca`)

- [ ] **Retrocompatibilidade do Estado `S`:** Contas existentes no Firestore (`familia-alex-gabi`, cartões com IDs numéricos ou string `'agi'`, compras com `escapeHtml` legado) carregam sem exceções em `loadState()` e `loadFromCloud()`.
- [ ] **Identidade Familiar & Sessão:** `docId()` mantém precedência de `dnm_familia_id`; `escutarSincronizacaoTempoReal()` nunca sobrescreve `S.membroAtivoId`; `atualizarAppCompleto()` nunca apaga `localStorage['dnm_*']` nem o IndexedDB do Firebase Auth.
- [ ] **Precisão Monetária:** Parcelamentos, limites, rotativo, abatimentos e reconciliações calculam em centavos inteiros (`Math.round(val * 100)`).
- [ ] **Zero Dupla Contagem:** Lançamentos via `#m-gasto` com origem `cartao` ou via `#m-compra-cartao` entram **uma única vez** em `calcTotais()`, `calcularStatusTetosCategorias()`, `calcularTop10GastosDoMes()` e `renderGastos()`.
- [ ] **PWA & Offline:** Se offline, `atualizarAppCompleto()` aborta a limpeza de `CacheStorage` e mantém o app operante via fallback de `sw.js`.
- [ ] **Suíte `test_auth_sync_familia.js`:** Todos os testes passam (com atualização explícita dos casos da Seção 10 para refletir o fim da dupla contagem e uso de datas relativas/competência válida frente à regra de 60 dias).
