const { contactConfig, unavailable } = require("../lib/contact-config");

module.exports = function getContactConfig(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ message: "Método não permitido." });
  }
  const config = contactConfig(process.env);
  if (!config) return res.status(503).json({ message: unavailable });
  return res.status(200).json({ siteKey: config.TURNSTILE_SITE_KEY });
};
