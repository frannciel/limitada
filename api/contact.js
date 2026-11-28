const nodemailer = require("nodemailer");
const { ContactError, parseForm, validateFields, validateAttachment, quote } = require("../lib/contact");

const { contactConfig, unavailable } = require("../lib/contact-config");

function createHandler({ env = process.env, fetch = globalThis.fetch, createTransport = nodemailer.createTransport } = {}) {
  return async function contact(req, res) {
    res.setHeader("Cache-Control", "no-store");
    if (req.method !== "POST") {
      res.setHeader("Allow", "POST");
      return res.status(405).json({ message: "Método não permitido." });
    }

    const config = contactConfig(env);
    if (!config) return res.status(503).json({ message: unavailable });
    const { TURNSTILE_SECRET_KEY, SMTP_HOST, SMTP_PORT, SMTP_SECURE,
      SMTP_USER, SMTP_PASS, MAIL_FROM, MAIL_TO } = config;

    const receivedAt = new Date();
    try {
      const { fields, attachment } = await parseForm(req);
      validateFields(fields);
      const challengeError = new ContactError(403, "Conclua a verificação de segurança e tente novamente.");
      if (!fields.token) throw challengeError;
      const verification = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
        method: "POST",
        body: new URLSearchParams({ secret: TURNSTILE_SECRET_KEY, response: fields.token }),
        signal: AbortSignal.timeout(5000),
      });
      if (!verification.ok) throw new ContactError(503, unavailable);
      const result = await verification.json();
      if (!result.success && result["error-codes"]?.some((code) =>
        ["missing-input-secret", "invalid-input-secret", "internal-error"].includes(code))) {
        throw new ContactError(503, unavailable);
      }
      if (!result.success || result.action !== "contact") throw challengeError;

      const { name, organization, email, topic, message } = fields;
      const attachments = await validateAttachment(attachment, topic);
      const transport = createTransport({
        host: SMTP_HOST, port: Number(SMTP_PORT), secure: SMTP_SECURE === "true",
        auth: { user: SMTP_USER, pass: SMTP_PASS },
        connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 12000,
        disableFileAccess: true, disableUrlAccess: true,
      });
      const date = new Intl.DateTimeFormat("pt-BR", {
        dateStyle: "full", timeStyle: "medium", timeZone: "America/Sao_Paulo",
      }).format(receivedAt);
      const info = await transport.sendMail({
        from: MAIL_FROM,
        to: MAIL_TO,
        replyTo: email,
        subject: `${topic === quote ? "[COTAÇÃO]" : "[CONTATO GOVNEX]"} ${topic}`,
        text: [
          `Nome: ${name}`, `Órgão ou empresa: ${organization || "Não informado"}`,
          `E-mail profissional: ${email}`, `Assunto: ${topic}`, `Recebido em: ${date} (Brasília)`,
          `Documentos: ${attachments.map((file) => file.filename).join(", ") || "Sem anexo"}`,
          "", "Mensagem:", message,
        ].join("\n"),
        attachments,
      });
      if (!info.accepted?.length || info.rejected?.length) throw new Error("SMTP recipient rejected");
      return res.status(200).json({ message: "Obrigado! Sua solicitação foi enviada." });
    } catch (error) {
      if (error instanceof ContactError) return res.status(error.status).json({ message: error.message });
      return res.status(503).json({ message: unavailable });
    }
  };
}

module.exports = createHandler();
module.exports.createHandler = createHandler;
