const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Readable } = require("node:stream");
const { buffer } = require("node:stream/consumers");
const { ZipFile } = require("yazl");
const { createHandler } = require("../api/contact");
const { quote } = require("../lib/contact");

const env = {
  SMTP_HOST: "smtppro.zoho.com", SMTP_PORT: "465", SMTP_SECURE: "true",
  SMTP_USER: "sender@example.test", SMTP_PASS: "smtp-test-fixture",
  MAIL_FROM: "sender@example.test", MAIL_TO: "receiver@example.test",
  TURNSTILE_SITE_KEY: "test-public-key", TURNSTILE_SECRET_KEY: "test-private-key",
};
const fixture = {
  name: "Ana", organization: "Exemplo", email: "ana@example.test",
  topic: "Licenças e softwares", message: "Solicitação de informações", website: "", token: "test-token",
};
const pdf = new Blob(["%PDF-1.4\nstartxref\n10\n%%EOF\n"], { type: "application/pdf" });
const officeFormats = [
  ["docx", "word/document.xml", "wordprocessingml", "document", "wordprocessingml.document"],
  ["xlsx", "xl/workbook.xml", "spreadsheetml", "workbook", "spreadsheetml.sheet"],
];

async function officeFile([, part, namespace, root, type], manifestType = type) {
  const archive = new ZipFile();
  archive.addBuffer(Buffer.from(`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/${part}" ContentType="application/vnd.openxmlformats-officedocument.${manifestType}.main+xml"/></Types>`), "[Content_Types].xml");
  archive.addBuffer(Buffer.from('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>'), "_rels/.rels");
  archive.addBuffer(Buffer.from(`<${root} xmlns="http://schemas.openxmlformats.org/${namespace}/2006/main"/>`), part);
  archive.end();
  return new Blob([await buffer(archive.outputStream)], { type: `application/vnd.openxmlformats-officedocument.${type}` });
}

async function send({ fields = {}, attachment, method = "POST", config = env,
  challenge = async () => ({ success: true, action: "contact" }),
  smtp = async () => ({ accepted: [env.MAIL_TO], rejected: [] }), contentLength } = {}) {
  const form = new FormData();
  for (const [name, value] of Object.entries({ ...fixture, ...fields })) {
    if (value !== null) form.append(name, value);
  }
  if (attachment) form.append("attachment", ...attachment);
  const multipart = new Response(form);
  const req = Readable.fromWeb(multipart.body);
  req.method = method;
  req.headers = { "content-type": multipart.headers.get("content-type"), "content-length": contentLength };
  const result = { headers: {} };
  const res = {
    setHeader(key, value) { result.headers[key] = value; },
    status(code) { result.status = code; return this; },
    json(body) { result.body = body; return this; },
  };
  await createHandler({
    env: config,
    async fetch(url, options) {
      assert.match(url, /turnstile\/v0\/siteverify$/);
      assert.equal(options.body.get("secret"), env.TURNSTILE_SECRET_KEY);
      return { ok: true, json: challenge };
    },
    createTransport(options) {
      result.smtp = options;
      return { async sendMail(mail) { result.mail = mail; return smtp(); } };
    },
  })(req, res);
  return result;
}

test("envia sem anexo com remetente institucional, Reply-To e horário de Brasília", async () => {
  const result = await send();
  assert.equal(result.status, 200);
  assert.equal(result.smtp.host, env.SMTP_HOST);
  assert.equal(result.smtp.port, 465);
  assert.equal(result.smtp.secure, true);
  assert.equal(result.mail.from, env.MAIL_FROM);
  assert.equal(result.mail.to, env.MAIL_TO);
  assert.equal(result.mail.replyTo, fixture.email);
  assert.equal(result.mail.subject, "[CONTATO GOVNEX] Licenças e softwares");
  assert.match(result.mail.text, /Recebido em: .*\(Brasília\)/);
  assert.deepEqual(result.mail.attachments, []);
});

test("envia PDF em cotação e higieniza o nome do arquivo", async () => {
  const result = await send({ fields: { topic: quote }, attachment: [pdf, "../Termo - técnica.pdf"] });
  assert.equal(result.status, 200);
  assert.equal(result.mail.subject, `[COTAÇÃO] ${quote}`);
  assert.equal(result.mail.attachments[0].filename, "Termo-tecnica.pdf");
  assert.deepEqual(result.mail.attachments[0].content, Buffer.from(await pdf.arrayBuffer()));
});

for (const format of officeFormats) {
  test(`aceita ${format[0]} com estrutura OOXML`, async () => {
    const result = await send({ fields: { topic: quote }, attachment: [await officeFile(format), `itens.${format[0]}`] });
    assert.equal(result.status, 200, result.body.message);
    assert.equal(result.mail.attachments.length, 1);
  });
}
test("rejeita OOXML com manifesto incompatível", async () => {
  const result = await send({ fields: { topic: quote }, attachment: [await officeFile(officeFormats[0], "invalid"), "a.docx"] });
  assert.equal(result.status, 400);
  assert.equal(result.mail, undefined);
});

const maxPdf = new Blob(["%PDF-1.4\n", Buffer.alloc(3_999_973, 32), "startxref\n10\n%%EOF"], { type: "application/pdf" });
test("aceita exatamente 4 MB de anexo com sobrecarga multipart", async () => {
  assert.equal(maxPdf.size, 4_000_000);
  const result = await send({ fields: { topic: quote }, attachment: [maxPdf, "limite.pdf"] });
  assert.equal(result.status, 200);
});

for (const [name, options, code] of [
  ["anexo fora da cotação", { attachment: [pdf, "termo.pdf"] }, 400],
  ["estrutura inválida", { fields: { topic: quote }, attachment: [new Blob(["texto"], { type: "application/pdf" }), "falso.pdf"] }, 400],
  ["extensão inválida", { fields: { topic: quote }, attachment: [pdf, "termo.exe"] }, 400],
  ["MIME incompatível", { fields: { topic: quote }, attachment: [new Blob([pdf], { type: "image/png" }), "termo.pdf"] }, 400],
  ["arquivo acima do limite", { fields: { topic: quote }, attachment: [new Blob([maxPdf, " "]), "grande.pdf"] }, 413],
  ["multipart acima do limite sem Content-Length", { fields: { topic: quote }, attachment: [new Blob([Buffer.alloc(4_100_000)]), "grande.pdf"] }, 413],
  ["Content-Length acima do limite", { contentLength: "4100001" }, 413],
  ["nome ausente", { fields: { name: null } }, 400],
  ["mensagem em branco", { fields: { message: "  " } }, 400],
  ["mensagem acima do limite", { fields: { message: "a".repeat(4001) } }, 400],
  ["assunto não permitido", { fields: { topic: "Outro" } }, 400],
  ["injeção no Reply-To", { fields: { email: "ana@example.test\r\nBcc: outra@example.test" } }, 400],
  ["honeypot preenchido", { fields: { website: "spam" } }, 400],
  ["token ausente", { fields: { token: null } }, 403],
  ["token rejeitado", { challenge: async () => ({ success: false }) }, 403],
  ["token de outra ação", { challenge: async () => ({ success: true, action: "login" }) }, 403],
  ["configuração ausente", { config: {} }, 503],
  ["método GET", { method: "GET" }, 405],
]) {
  test(`bloqueia ${name}`, async () => {
    const result = await send(options);
    assert.equal(result.status, code);
    assert.equal(result.mail, undefined);
  });
}

test("reporta falha de autenticação sem expor detalhes", async () => {
  const result = await send({ smtp: async () => { throw new Error(env.SMTP_PASS); } });
  assert.equal(result.status, 503);
  assert.ok(!result.body.message.includes(env.SMTP_PASS));
});

test("não informa sucesso quando o SMTP recusa o destinatário", async () => {
  const result = await send({ smtp: async () => ({ accepted: [], rejected: [env.MAIL_TO] }) });
  assert.equal(result.status, 503);
});
