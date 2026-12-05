# ADR-0006 — Importar do IITC (export feito pelo usuário)

- **Status:** aceito pelo dono (pedido de 05/12/2026), v1.14.0.
- **Contexto:** o dono planeja campos no IITC Prime (celular) com plugins como o Fan Fields 2, que desenham o
  plano como linhas no Draw Tools. Levar esse plano à mão para o Field Planner é lento, e o que ele quer saber
  antes de sair a pé é quantas chaves de cada portal precisa. A política de conformidade (README) já aceita
  arquivos JSON/texto que o próprio usuário prepara e importa (regra 5).
- **Sobre o IITC:** é uma ferramenta de terceiros, tolerada mas **não autorizada oficialmente pela Niantic**.
  Por isso o Field Planner não fala com o IITC nem com nada da Niantic: o usuário exporta no IITC, por conta
  própria, e o app só lê esse texto.

## Decisão

1. **Nenhuma requisição nova.** `iitcimport.js` são funções puras sobre o texto recebido (colado ou de um
   arquivo escolhido pelo usuário). Sem `fetch`, XHR, WebSocket ou URL; a CSP não muda. O app não roda dentro
   do IITC, não injeta plugin e não abre nenhum endereço.
2. **Lista fechada do que é lido.** Draw Tools: `type`, `latLngs`/`latLng` (só `lat` e `lng`). Bookmarks:
   `label` e `latlng` de cada item em `portals`. Tudo o mais (`guid`, cor, dono, agente, timestamps, `maps`)
   nunca é copiado: a leitura monta objetos novos só com `lat`, `lng` e o rótulo. Portais novos passam por
   `sanitizePortal` e bloqueadores por `sanitizeBlocker`, como qualquer import (regra 4).
3. **Casamento local a 15 m** (mesmo limiar do ADR-0005) com os portais cadastrados e com os bookmarks.
   Portais novos se chamam "IITC NN" e levam a observação "importado do IITC DD/MM HH:MM".
4. **Orientação exata.** O IITC não guarda a direção dos links. Cada link escolhe a origem de forma a
   minimizar a maior demanda de chaves (links chegando num portal) com no máximo `maxOut` links saindo de cada
   portal. Para um D fixo, a viabilidade é um fluxo com limites inferiores (portal de grau g é origem de x
   links, max(0, g−D) ≤ x ≤ min(g, maxOut)), resolvido por fluxo máximo (Dinic) numa circulação; a busca
   binária em D dá o ótimo. Sem orientação viável para D = grau máximo, a prévia avisa.
5. **Prévia antes de gravar** e três ações: só portais, como plano ou como bloqueadores. Tudo entra no
   ↶ Desfazer; gravar como plano guarda também o registro do plano anterior no passo de desfazer.

## Plano gravado e `plan.js`

- O plano usa o formato do otimizador (`steps`, `links`, `fields`, `keysUsed`, `keysMissing`,
  `maxKeyDemand`) e passa por `FPPlan.makeRecord`; `sanitizeRecord` e `validate` o aceitam (teste em
  `tests/iitc-import.test.js`).
- É gravado como **simulação** (`simulation: true`) e **fixado**: as chaves não são conferidas na montagem; a
  lista de farm mostra o que buscar. Ao entrar no Modo em campo, a conversão de simulação para campo já
  existente revalida com as chaves reais.
- O IITC não diz a ordem dos links. O app monta uma ordem repetindo o jogo (`State` do otimizador): a cada
  passo faz um link possível que deixe sob campo o menor número de portais que ainda têm links a fazer, e
  agrupa os links da mesma origem. Não é a ordem ótima de caminhada. Links que não cabem em nenhuma ordem
  (cruzam outro link ou bloqueador, origem sob campo) ficam de fora e a prévia diz quantos.
- O jogo cria só o maior campo de cada lado de um link (modelo do otimizador). Por isso o número de campos do
  plano gravado pode ser menor que o de triângulos do desenho; a prévia mostra os dois quando diferem.
- Se a melhor orientação ainda passa de **Máx. chaves por portal**, o plano é montado mesmo assim (para mostrar
  a demanda real) e a validação do plano aponta os links que passam do limite.
- Portais novos entram com o nível padrão do app (L5), como no cadastro manual: o alcance do link segue o
  nível informado.

## Consequências

- Garantido em teste: `iitcimport.js` não contém `fetch`, XHR, WebSocket, EventSource nem URL, nem domínio da
  Niantic; não lê `.guid`, `.owner`, `.team`, `.timestamp` nem `.color`; o `guid` de um bookmark não chega ao
  resultado. No navegador (walkthrough da v1.14.0), `guid`, dono, cor e timestamp do arquivo não aparecem no
  `localStorage` nem no export JSON.
- Os formatos dos plugins podem mudar; o parser recusa com mensagem clara o que não reconhece.
- O IITC pode deixar de ser tolerado; como o app só lê um arquivo do usuário, nada no Field Planner depende de
  o IITC funcionar.
