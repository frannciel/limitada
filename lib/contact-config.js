const unavailable = "O formulário está indisponível no momento. Tente novamente mais tarde.";
const keys = [
  "TURNSTILE_SITE_KEY", "TURNSTILE_SECRET_KEY", "SMTP_HOST", "SMTP_PORT",
  "SMTP_SECURE", "SMTP_USER", "SMTP_PASS", "MAIL_FROM", "MAIL_TO",
];

function contactConfig(env) {
  if (!keys.every((key) => env[key]?.trim()) || env.SMTP_PORT !== "465" || env.SMTP_SECURE !== "true") {
    return null;
  }
  return Object.fromEntries(keys.map((key) => [key, env[key]]));
}

module.exports = { contactConfig, unavailable };
