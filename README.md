# Govnex Soluções Digitais

Site institucional em HTML, CSS e JavaScript. A Vercel publica os arquivos estáticos e executa `POST /api/contact` em Node.js 24. A rota `GET /api/contact-config` entrega apenas a chave pública do Turnstile.

## Desenvolvimento local

1. Use Node.js 24 e execute `npm ci`.
2. Copie `.env.example` para `.env.local` e preencha as variáveis para testes de integração. Use uma caixa de teste para homologação.
3. Rode `npx vercel dev` na raiz e abra a URL mostrada pela CLI. Para os testes automatizados, execute `npm test`. Os testes de navegador usam Chromium. Informe seu executável com `CHROMIUM_PATH` ou rode `npx playwright-core install chromium`.
4. Execute `npm run build` para gerar os arquivos estáticos em `dist/`. As funções em `api/` são empacotadas pela Vercel.

## Variáveis na Vercel

Cadastre as variáveis em **Settings → Environment Variables** nos ambientes de Preview e Production que usar e gere um novo deploy. Preserve as credenciais SMTP já cadastradas. Mantenha o segredo Turnstile e a senha de aplicativo exclusivamente no servidor.

| Variável | Valor |
| --- | --- |
| `SMTP_HOST` | `smtppro.zoho.com` |
| `SMTP_PORT` | `465` |
| `SMTP_SECURE` | `true` |
| `SMTP_USER` | Conta institucional do Zoho Mail |
| `SMTP_PASS` | Senha de aplicativo dessa conta |
| `MAIL_FROM` | Um remetente autorizado pelo Zoho |
| `MAIL_TO` | Caixa institucional que recebe os pedidos |
| `TURNSTILE_SITE_KEY` | Chave pública do widget |
| `TURNSTILE_SECRET_KEY` | Chave secreta do widget |

No painel do Cloudflare Turnstile, crie um widget e autorize o hostname público e o hostname estável de homologação, se utilizado. Para um teste local de ponta a ponta, use um widget separado autorizado para o hostname local. Para testar sem chaves, execute a suíte com mocks. As chaves fictícias do Cloudflare omitem a ação na resposta e não são compatíveis com essa verificação. A API exige verificação no Siteverify com a ação `contact` e o Turnstile consome cada token uma única vez. Sem configuração válida, a solicitação é bloqueada.

## Publicação e limite de requisições

Importe o repositório na Vercel com a raiz do Git como diretório raiz. Use o preset **Other** e mantenha as configurações de build do `vercel.json`. Para o site institucional comercial, use **Pro** ou **Enterprise**. O [plano Hobby](https://vercel.com/docs/plans/hobby) é restrito ao uso pessoal e não comercial. Confira o plano efetivo da equipe antes de publicar.

Em **Firewall → Configure → Custom Rules**, configure e publique uma regra para o método `POST` e o caminho `/api/contact` (considere também a variante com barra final). Escolha **Rate Limit**, **Fixed Window**, chave de contagem por **IP** e, como limite inicial, **5 requisições por 60 segundos**, com ação **Too Many Requests (429)**. Valide a resposta acima do limite no Preview e confirme a regra aplicada na produção. A proteção de volume depende dessa regra externa. A verificação obrigatória de tokens de uso único continua sendo aplicada pela função. [Documentação do Vercel WAF](https://vercel.com/docs/vercel-firewall/vercel-waf/rate-limiting)

A função aceita um anexo por cotação de até 4.000.000 bytes. O corpo multipart completo pode ter até 4.100.000 bytes, com margem para o [limite da Vercel de 4,5 MB](https://vercel.com/docs/functions/limitations). Os documentos ficam em memória durante a requisição e são enviados à caixa de destino. A inspeção de anexos verifica a estrutura básica dos formatos e não realiza varredura antimalware.

## Homologação

1. Confira em desktop e celular os rótulos, os dados do rodapé, o telefone e a mensagem preenchida pelo botão WhatsApp. Selecione cotação, anexe um arquivo e mude o assunto para verificar a limpeza.
2. Envie uma solicitação sem anexo e uma cotação com PDF, DOCX ou XLSX. Confirme a chegada ao Zoho, o assunto, os dados, o horário de Brasília, o documento e o destino ao usar **Responder**.
3. Confirme que um arquivo inválido ou maior que 4 MB é rejeitado e que os dados continuam preenchidos após uma falha. Verifique uma tentativa sem token e repita requisições em Preview para confirmar o HTTP 429 no WAF.
4. Os testes automatizados simulam Siteverify e SMTP. O teste no Preview com o Zoho valida a autenticação e o recebimento reais.
