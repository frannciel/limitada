const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createServer } = require("node:http");
const { once } = require("node:events");
const { readFile } = require("node:fs/promises");
const { join } = require("node:path");
const { chromium } = require("playwright-core");

const files = new Map(Object.entries({
  "/": ["index.html", "text/html; charset=utf-8"],
  "/styles.css": ["styles.css", "text/css"],
  "/script.js": ["script.js", "text/javascript"],
}));

async function startBrowser(t, viewport) {
  const server = createServer(async (req, res) => {
    const asset = files.get(req.url);
    if (!asset) {
      res.writeHead(404).end();
      return;
    }
    const [file, type] = asset;
    res.writeHead(200, { "Content-Type": type }).end(await readFile(join(__dirname, "..", file)));
  }).listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport });
  await page.route(/^https?:\/\//, (route) => {
    if (new URL(route.request().url()).hostname === "127.0.0.1") return route.fallback();
    return route.abort();
  });
  return { page, url: `http://127.0.0.1:${server.address().port}/` };
}

for (const [label, viewport] of [
  ["desktop", { width: 1440, height: 900 }],
  ["mobile", { width: 375, height: 812 }],
]) {
  test(`alinhamento, rodapé, telefone e WhatsApp em ${label}`, async (t) => {
    const { page, url } = await startBrowser(t, viewport);
    await page.goto(url);
    const required = page.locator(".field-title span[aria-hidden=true]");
    assert.equal(await required.count(), 4);
    for (const mark of await required.all()) {
      const sameLine = await mark.evaluate((asterisk) => {
        const range = document.createRange();
        range.selectNodeContents(asterisk.parentNode.firstChild);
        return Math.abs(range.getBoundingClientRect().top - asterisk.getBoundingClientRect().top) < 2;
      });
      assert.equal(sameLine, true);
    }
    const name = await page.locator("#name").boundingBox();
    const org = await page.locator("#organization").boundingBox();
    const email = await page.locator("#email").boundingBox();
    const topic = await page.locator("#topic").boundingBox();
    if (label === "desktop") {
      assert.equal(name.y, org.y);
      assert.equal(email.y, topic.y);
      assert.equal(name.x, email.x);
    } else {
      assert.ok(name.y < org.y && org.y < email.y && email.y < topic.y);
      assert.equal(name.x, topic.x);
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), viewport.width);
    assert.match(await page.locator(".footer-company-details").innerText(), /70\.257\.452\/0001-39/);
    assert.match(await page.locator(".footer-company-details").innerText(), /70\.702-906/);
    assert.equal(await page.locator('a[href^="tel:"]').getAttribute("href"), "tel:+5561995775152");
    const whatsapp = new URL(await page.locator(".whatsapp-float").getAttribute("href"));
    assert.equal(whatsapp.origin + whatsapp.pathname, "https://wa.me/5561995775152");
    assert.equal(whatsapp.searchParams.get("text"), "Olá! Gostaria de obter informações sobre as soluções e serviços da Govnex.");
  });
}

test("limpa o anexo ao mudar assunto e preserva os dados após falha de envio", async (t) => {
  const { page, url } = await startBrowser(t, { width: 375, height: 812 });
  await page.route("**/api/contact-config", (route) => route.fulfill({ json: { siteKey: "mock-site-key" } }));
  await page.route("https://challenges.cloudflare.com/**", (route) => route.fulfill({
    contentType: "text/javascript",
    body: `window.turnstile = {
      render(_, options) { this.options = options; options.callback("mock-token"); return "widget"; },
      reset() { this.options.callback("renewed-token"); }
    };`,
  }));
  let attempts = 0;
  let finishFirst;
  const firstRequest = new Promise((resolve) => { finishFirst = resolve; });
  await page.route("**/api/contact", async (route) => {
    attempts++;
    const body = route.request().postData();
    if (attempts === 1) {
      assert.match(body, /termo\.pdf/);
      await firstRequest;
      return route.fulfill({ status: 503, json: { message: "Tente novamente." } });
    }
    assert.match(body, /renewed-token/);
    return route.fulfill({ status: 200, json: { message: "Obrigado!" } });
  });
  await page.goto(url);
  const button = page.getByRole("button", { name: "Enviar solicitação" });
  const topic = page.locator("#topic");
  const attachment = page.locator("#attachment");
  const file = { name: "termo.pdf", mimeType: "application/pdf", buffer: Buffer.from("PDF") };
  assert.equal(await attachment.isVisible(), false);
  await topic.selectOption("Pedido de cotação de preços");
  await attachment.setInputFiles(file);
  await topic.selectOption("Outros assuntos");
  assert.equal(await attachment.isVisible(), false);
  assert.equal(await attachment.inputValue(), "");
  await topic.selectOption("Pedido de cotação de preços");
  await attachment.setInputFiles(file);
  await page.locator("#name").fill("Ana");
  await page.locator("#email").fill("ana@example.test");
  await page.locator("#message").fill("Mensagem de teste");
  await button.click();
  await page.getByRole("status").getByText("Enviando solicitação...").waitFor();
  assert.equal(await button.isDisabled(), true);
  await page.locator("#contact-form").dispatchEvent("submit");
  finishFirst();
  await page.getByRole("status").getByText("Tente novamente.").waitFor();
  assert.equal(attempts, 1);
  assert.equal(await page.locator("#name").inputValue(), "Ana");
  assert.equal(await page.locator("#message").inputValue(), "Mensagem de teste");
  assert.match(await attachment.inputValue(), /termo\.pdf$/);
  await button.click();
  await page.getByRole("status").getByText("Obrigado!").waitFor();
  assert.equal(attempts, 2);
  assert.equal(await page.locator("#name").inputValue(), "");
  assert.equal(await attachment.isVisible(), false);
});
