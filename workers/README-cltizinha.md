# Cltizinha — Caixa de Pensamentos

Esta implementação acrescenta uma caixa persistente à Cltizinha e um agendador de pensamentos.

## O que será instalado
- Tabela D1 criada automaticamente: \`cltizinha_pensamentos\`.
- Ações HTTP: \`thought_add\`, \`thought_list\`, \`thought_update\`, \`thought_delete\` e \`thought_generate\`.
- Geração automática de até quatro pensamentos a cada janela de 24 horas.
- Cron Trigger às 00h, 06h, 12h e 18h de Brasília (UTC cron: \`0 3,9,15,21 * * *\`).
- Revisão de código em modo leitura; nenhuma alteração é feita no content.js.
- Publicação do Worker somente por acionamento manual no GitHub Actions com a confirmação booleana.

## Segurança e compatibilidade
- Mantém os bindings existentes porque o deploy usa o endpoint de atualização de conteúdo, que não substitui as configurações/bindings do Worker.
- Mantém o IP autorizado e os fluxos de chat/memória existentes.
- Não cria commits nem publica alterações no repositório do Ink.
- A caixa utiliza o binding D1 já existente (\`DB\`) e Workers AI (\`AI\`).
- A leitura automática do Ink (\`content.js\`) não é modificada por esta alteração.

## Segredos necessários no GitHub
- \`CLOUDFLARE_API_TOKEN\`
- \`CLOUDFLARE_ACCOUNT_ID\`

## Como publicar
Depois que esta alteração for integrada à branch principal:
1. Abra Actions no GitHub.
2. Escolha "Cltizinha — instalar Caixa de Pensamentos".
3. Clique em "Run workflow".
4. Marque \`autorizar_publicacao = true\` somente para autorizar a publicação em produção.

A validação de sintaxe também roda no evento de Pull Request.
