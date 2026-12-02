# Plano de Correção — Mural & Chat da Família (`#m-chat-familia`)

**Status:** Concluído, auditado pelo QA (VEREDITO: APROVADO) e publicado na branch `main`  
**Data:** 2026-12-01

## 1. Diagnóstico (Causa Raiz)
- Em `index.html:204`, a classe global `.btn` define `width: 100%; margin-top: 8px;`.
- Na barra inferior de envio do modal `#m-chat-familia` (`index.html:3188-3198`), o `<label for="chat-familia-input-foto" class="btn">` (`📷`) e o `<button id="chat-familia-btn-enviar" class="btn btn-g">` (`Enviar`) **não** possuem `width: auto` nem `flex-shrink: 0`.
- Dentro do container `display: flex`, os dois botões com `width: 100%` esmagam o `<textarea id="chat-familia-input-texto">` para largura ~0px, deixando visível apenas a opção de enviar foto e impossibilitando escrever.
- Além disso, funções auxiliares do chat da família (`alternarFixarMensagemFamilia`, `reagirMensagemFamilia`, `excluirMensagemFamilia`) ainda usam `m.id === msgId` sem `String()`.

## 2. Alterações Planejadas
1. **`index.html` (`#m-chat-familia`, L3188–3199):**
   - Aplicar `width:auto; flex-shrink:0; margin:0;` no `<label class="btn">` (`📷`) e no `<button id="chat-familia-btn-enviar">`.
   - Configurar `#chat-familia-input-texto` com `flex:1; min-width:120px; min-height:40px; background:var(--bg3); color:var(--text);` para ficar visível, legível e clicável no celular (Android/iOS) e desktop.
2. **`app.js` (Mural & Chat Família):**
   - Padronizar `String(m.id) === String(msgId)` em `alternarFixarMensagemFamilia()`, `reagirMensagemFamilia()` e `excluirMensagemFamilia()`.
3. **`test_auth_sync_familia.js`:**
   - Adicionar teste validando a estrutura flexível de `#m-chat-familia` (botões com `width:auto` e `textarea` com `flex:1`) e o envio de recado de texto via `enviarMensagemFamilia()`.
4. **Validação & Deploy:**
   - Executar `node test_auth_sync_familia.js`, auditoria do `qa-seguranca` e `git push origin main`.
