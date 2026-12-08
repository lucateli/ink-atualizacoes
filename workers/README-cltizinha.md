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


## Google Drive — cérebro e backup privado

A integração usa o escopo restrito `drive.appdata`: os arquivos ficam na pasta privada de dados do aplicativo e não aparecem na pasta comum do Drive.

### Configuração necessária no Worker

Cadastre no ambiente do Worker:

- Secret `GOOGLE_CLIENT_ID`: ID do cliente OAuth do Google.
- Secret `GOOGLE_CLIENT_SECRET`: segredo do cliente OAuth.
- Variable `GOOGLE_REDIRECT_URI`: URL HTTPS exata do callback, por exemplo `https://SEU-WORKER.workers.dev/google/callback`.
- Secret `GOOGLE_TOKEN_ENCRYPTION_KEY`: chave aleatória de 32 bytes codificada em Base64.

Gere a chave de criptografia com Node.js:
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

No cliente OAuth do Google, cadastre exatamente o mesmo endereço de callback em "URIs de redirecionamento autorizados". Ative a Google Drive API.

### Fluxo

1. O usuário autorizado abre `/google/connect` no Worker e concede acesso.
2. `/google/callback` valida um state aleatório, temporário e de uso único.
3. O refresh token é cifrado com AES-256-GCM antes de ser armazenado no D1.
4. A ação POST `google_status` informa se a conta está conectada.
5. A ação POST `google_backup` cria/atualiza `cltizinha-brain-backup.json` em `appDataFolder`.
6. A ação POST `google_restore` exige `confirmed: true` e restaura os registros sem apagar os dados atuais.

O backup inclui memórias, conversas, pensamentos, lições, planejamentos e modelos neurais. O arquivo fica limitado a 4 MB. A restauração valida os tipos e acrescenta/atualiza dados; não apaga o banco atual.

### Segurança

- O callback OAuth não depende do IP do navegador: a validação é feita pelo state aleatório, temporário e de uso único guardado no D1.
- As rotas de conexão e as ações de backup continuam sob o controle de IP existente.
- Os tokens nunca são retornados ao cliente e ficam cifrados no D1.
- A integração não publica código nem altera o `content.js`.
- O deploy do Worker continua sendo uma ação manual separada, autorizada no workflow.


A restauração do backup também recupera o histórico de mensagens quando os registros passam pela validação de sessão e papel (`user`/`assistant`).