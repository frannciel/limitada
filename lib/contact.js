const Busboy = require("busboy");
const yauzl = require("yauzl");
const { SaxesParser } = require("saxes");
const path = require("node:path");

const maxFile = 4_000_000;
const maxBody = 4_100_000;
const quote = "Pedido de cotação de preços";
const topics = new Set([
  "Licenças e softwares", quote, "Serviços especializados de TI",
  "Parcerias com fabricantes", "Outros assuntos",
]);
const limits = { name: 120, organization: 160, email: 254, topic: 60, message: 4000, website: 200, token: 2048 };
const fileTypes = {
  ".pdf": { mime: "application/pdf" },
  ".docx": {
    mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    main: "word/document.xml",
    root: "document",
    namespace: "wordprocessingml",
    type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml",
  },
  ".xlsx": {
    mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    main: "xl/workbook.xml",
    root: "workbook",
    namespace: "spreadsheetml",
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml",
  },
};

class ContactError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const invalidForm = () => new ContactError(400, "Confira os dados obrigatórios e tente novamente.");
const tooLarge = () => new ContactError(413, "O anexo deve ter até 4 MB.");
const invalidFile = () => new ContactError(400, "Selecione um arquivo PDF, DOCX ou XLSX válido.");

async function readBody(req) {
  if (Number(req.headers["content-length"]) > maxBody) throw tooLarge();
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxBody) {
      req.resume();
      throw tooLarge();
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

async function parseForm(req) {
  if (!/^multipart\/form-data\s*;/i.test(req.headers["content-type"] || "")) {
    throw new ContactError(415, "Envie a solicitação pelo formulário de contato.");
  }
  const body = await readBody(req);
  return new Promise((resolve, reject) => {
    let parser;
    try {
      parser = Busboy({
        headers: req.headers,
        defParamCharset: "utf8",
        limits: { fieldSize: 16_001, fields: 7, files: 1, parts: 9, fileSize: maxFile + 1 },
      });
    } catch {
      reject(invalidForm());
      return;
    }

    const fields = Object.create(null);
    let attachment;
    let error;
    parser.on("field", (key, value, info) => {
      if (!Object.hasOwn(limits, key) || Object.hasOwn(fields, key) ||
          info.valueTruncated || value.length > limits[key]) {
        error ??= invalidForm();
        return;
      }
      fields[key] = value.trim();
    });
    parser.on("file", (key, stream, info) => {
      const chunks = [];
      stream.on("limit", () => { error ??= tooLarge(); });
      stream.on("error", () => { error ??= invalidForm(); });
      stream.on("data", (chunk) => chunks.push(chunk));
      stream.on("end", () => {
        const content = Buffer.concat(chunks);
        if (key !== "attachment") error ??= invalidForm();
        else if (info.filename || content.length) attachment = { ...info, content };
      });
    });
    for (const event of ["fieldsLimit", "filesLimit", "partsLimit"]) {
      parser.on(event, () => { error ??= invalidForm(); });
    }
    parser.on("error", () => reject(error ?? invalidForm()));
    parser.on("close", () => error ? reject(error) : resolve({ fields, attachment }));
    parser.end(body);
  });
}

function validateFields({ name, email, topic, message, website }) {
  // Accept a single mailbox with an ASCII dot-atom and DNS domain.
  const mailbox = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])$/i;
  if (!name || !message || !topics.has(topic) || !email || !mailbox.test(email) ||
      email.indexOf("@") > 64 || website) throw invalidForm();
}

function verifyOfficeArchive(content, format) {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(content, { lazyEntries: true, strictFileNames: true }, (error, zip) => {
      if (error) {
        reject(error);
        return;
      }
      const names = new Set();
      let declaredType = false;
      let expandedSize = 0;
      function fail(error) {
        zip.close();
        reject(error);
      }
      zip.on("error", fail);
      zip.on("end", () => {
        if (declaredType && names.has("_rels/.rels") && names.has(format.main)) resolve();
        else fail(invalidFile());
      });
      zip.on("entry", (entry) => {
        expandedSize += entry.uncompressedSize;
        if (names.has(entry.fileName) || names.size >= 2048 || expandedSize > 100_000_000 ||
            (entry.generalPurposeBitFlag & 1) || ![0, 8].includes(entry.compressionMethod)) {
          fail(invalidFile());
          return;
        }
        names.add(entry.fileName);
        const manifest = entry.fileName === "[Content_Types].xml";
        const relationships = entry.fileName === "_rels/.rels";
        if (!manifest && !relationships && entry.fileName !== format.main) {
          zip.readEntry();
          return;
        }
        if ((manifest || relationships) && entry.uncompressedSize > 256_000) {
          fail(invalidFile());
          return;
        }

        zip.openReadStream(entry, (error, stream) => {
          if (error) {
            fail(error);
            return;
          }
          const xml = new SaxesParser({ xmlns: true });
          let seenRoot = false;
          let invalid = false;
          xml.on("error", () => { invalid = true; });
          xml.on("doctype", () => { invalid = true; });
          xml.on("opentag", (tag) => {
            if (!seenRoot) {
              seenRoot = true;
              if (manifest) invalid ||= tag.local !== "Types" || tag.uri !== "http://schemas.openxmlformats.org/package/2006/content-types";
              else if (relationships) invalid ||= tag.local !== "Relationships" || tag.uri !== "http://schemas.openxmlformats.org/package/2006/relationships";
              else invalid ||= tag.local !== format.root || ![
                `http://schemas.openxmlformats.org/${format.namespace}/2006/main`,
                `http://purl.oclc.org/ooxml/${format.namespace}/main`,
              ].includes(tag.uri);
            }
            if (manifest && tag.local === "Override" &&
                tag.uri === "http://schemas.openxmlformats.org/package/2006/content-types" &&
                tag.attributes.PartName?.value === `/${format.main}` &&
                tag.attributes.ContentType?.value === format.type) declaredType = true;
          });
          stream.setEncoding("utf8");
          stream.on("data", (chunk) => {
            xml.write(chunk);
            if (invalid) stream.destroy(invalidFile());
          });
          stream.on("error", fail);
          stream.on("end", () => {
            xml.close();
            if (invalid || !seenRoot) fail(invalidFile());
            else zip.readEntry();
          });
        });
      });
      zip.readEntry();
    });
  });
}

async function validateAttachment(file, topic) {
  if (!file) return [];
  if (topic !== quote) throw new ContactError(400, "Anexos são permitidos apenas em pedidos de cotação.");
  const { content, mimeType } = file;
  if (content.length > maxFile) throw tooLarge();
  const ext = path.extname(file.filename || "").toLowerCase();
  if (!Object.hasOwn(fileTypes, ext) || !content.length) throw invalidFile();
  const format = fileTypes[ext];
  if (mimeType !== format.mime && mimeType !== "application/octet-stream") throw invalidFile();
  if (ext === ".pdf") {
    const header = content.subarray(0, 16).toString("latin1");
    const footer = content.subarray(-1024).toString("latin1");
    if (!/^%PDF-[12]\.\d[\r\n]/.test(header) || !/startxref\s+\d+\s+%%EOF\s*$/.test(footer)) {
      throw invalidFile();
    }
  } else {
    try {
      await verifyOfficeArchive(content, format);
    } catch {
      throw invalidFile();
    }
  }
  const base = path.basename(file.filename, path.extname(file.filename))
    .normalize("NFKD").replace(/\p{Mark}/gu, "").replace(/[^a-zA-Z0-9_]+/g, "-")
    .slice(0, 80).replace(/^-+|-+$/g, "");
  return [{ filename: (base || "documento") + ext, content, contentType: format.mime }];
}

module.exports = { ContactError, parseForm, validateFields, validateAttachment, quote };
