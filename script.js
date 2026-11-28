const menuToggle = document.querySelector(".menu-toggle");
const mainNav = document.querySelector(".main-nav");

if (menuToggle && mainNav) {
  menuToggle.addEventListener("click", () => {
    const isOpen = mainNav.classList.toggle("is-open");
    menuToggle.setAttribute("aria-expanded", String(isOpen));
    menuToggle.setAttribute("aria-label", isOpen ? "Fechar menu" : "Abrir menu");
  });
  mainNav.querySelectorAll("a").forEach((link) => {
    link.addEventListener("click", () => {
      mainNav.classList.remove("is-open");
      menuToggle.setAttribute("aria-expanded", "false");
      menuToggle.setAttribute("aria-label", "Abrir menu");
    });
  });
}

document.querySelectorAll("[data-interest]").forEach((link) => {
  link.addEventListener("click", () => {
    const topic = document.querySelector("#topic");
    if (!topic) return;
    const interest = link.dataset.interest;
    const matchingOption = Array.from(topic.options).find((option) => option.text === interest);
    if (matchingOption) topic.value = matchingOption.value;
    else if (interest === "Parcerias") topic.value = "Parcerias com fabricantes";
    topic.dispatchEvent(new Event("change"));
  });
});

const year = document.querySelector("#year");
if (year) year.textContent = new Date().getFullYear();

const contactForm = document.querySelector("#contact-form");
if (contactForm) setupContactForm();

function setupContactForm() {
  const formStatus = document.querySelector("#form-status");
  const topic = document.querySelector("#topic");
  const attachmentField = document.querySelector("#attachment-field");
  const attachment = document.querySelector("#attachment");
  const submit = contactForm.querySelector(".form-submit");
  const unavailable = "O formulário está indisponível no momento. Recarregue a página ou use o WhatsApp.";
  let widget;
  let token;
  let sending = false;

  function status(message, error = false) {
    formStatus.textContent = message;
    formStatus.dataset.error = String(error);
  }

  function updateAttachment() {
    const canAttach = topic.value === "Pedido de cotação de preços";
    attachmentField.hidden = !canAttach;
    attachment.disabled = !canAttach || sending;
    if (!canAttach) attachment.value = "";
  }

  topic.addEventListener("change", updateAttachment);
  window.addEventListener("pageshow", updateAttachment);
  updateAttachment();

  async function loadChallenge() {
    try {
      const response = await fetch("/api/contact-config", { signal: AbortSignal.timeout(8000) });
      if (!response.ok) throw new Error();
      const { siteKey } = await response.json();
      const script = document.createElement("script");
      script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      script.async = true;
      script.onerror = () => status(unavailable, true);
      script.onload = () => {
        try {
          widget = window.turnstile.render("#contact-challenge", {
            sitekey: siteKey,
            action: "contact",
            size: "flexible",
            language: "pt-br",
            "response-field": false,
            callback(value) {
              token = value;
              submit.disabled = sending;
            },
            "expired-callback"() {
              token = undefined;
              submit.disabled = true;
            },
            "error-callback"() {
              token = undefined;
              submit.disabled = true;
              if (!sending) status("Não foi possível concluir a verificação de segurança. Tente novamente ou recarregue a página.", true);
            },
          });
        } catch {
          status(unavailable, true);
        }
      };
      document.head.append(script);
    } catch {
      status(unavailable, true);
    }
  }

  contactForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (sending) return;
    if (!token) {
      status("Conclua a verificação de segurança antes de enviar.", true);
      return;
    }
    const file = attachment.files[0];
    if (file && (file.size === 0 || !/\.(pdf|docx|xlsx)$/i.test(file.name) || file.size > 4_000_000)) {
      status("Selecione um PDF, DOCX ou XLSX válido de até 4 MB.", true);
      attachment.focus();
      return;
    }

    const data = new FormData(contactForm);
    if (!file) data.delete("attachment");
    data.set("token", token);
    token = undefined;
    sending = true;
    const fields = contactForm.querySelectorAll("input, select, textarea");
    fields.forEach((field) => { field.disabled = true; });
    submit.disabled = true;
    status("Enviando solicitação...");

    try {
      const response = await fetch(contactForm.action, { method: "POST", body: data });
      if (response.status === 429) {
        status("Muitas tentativas. Aguarde alguns minutos e tente novamente.", true);
      } else if (response.status === 413) {
        status("O anexo deve ter até 4 MB.", true);
      } else {
        const { message } = await response.json();
        if (!message) throw new Error();
        status(message, !response.ok);
        if (response.ok) contactForm.reset();
      }
    } catch {
      status("Não foi possível confirmar o envio. Tente novamente em instantes.", true);
    } finally {
      sending = false;
      fields.forEach((field) => { field.disabled = false; });
      updateAttachment();
      if (widget !== undefined) window.turnstile.reset(widget);
    }
  });

  loadChallenge();
}
