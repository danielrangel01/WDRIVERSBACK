import dns from "dns";
try {
  if (dns.setDefaultResultOrder) dns.setDefaultResultOrder("ipv4first");
  dns.setServers(["8.8.8.8", "8.8.4.4", "1.1.1.1", "1.0.0.1"]);
} catch (_) {}
import "dotenv/config";

const getIsProd = () => {
  const v = (process.env.NODE_ENV || "").toLowerCase().trim();
  if (v === "production" || v === "prod") return true;
  if (process.env.RAILWAY_ENVIRONMENT_ID || process.env.RAILWAY_SERVICE_ID) return true;
  return false;
};
const getIsTest = () => process.env.NODE_ENV === "test" || process.env.VITEST === "true";

const fail = (name, hard = true) => {
  const msg = `\n❌ Variable de entorno obligatoria faltante: ${name}\n`;
  const isTestNow = getIsTest();
  if (hard && !isTestNow) {
    console.error(msg);
    process.exit(1);
  } else if (isTestNow) {
  } else {
    console.warn(msg);
  }
};

const jwtSecret = process.env.JWT_SECRET;
if (getIsProd() && (!jwtSecret || jwtSecret.length < 32)) {
  console.error("\n❌ En producción JWT_SECRET debe tener al menos 32 caracteres y no puede ser vacío.\n");
  if (!getIsTest()) process.exit(1);
}

function normalizeMongoUri(raw) {
  if (!raw) return raw;
  let u = String(raw).trim();
  if (!u.startsWith("mongodb://") && !u.startsWith("mongodb+srv://")) return u;
  try {
    const scheme = u.startsWith("mongodb+srv://") ? "mongodb+srv://" : "mongodb://";
    const rest = u.slice(scheme.length);
    const at = rest.lastIndexOf("@");
    if (at <= 0) return u;
    const userinfo = rest.slice(0, at);
    let hostdbquery = rest.slice(at + 1);
    let user = userinfo;
    let pass = "";
    const colon = userinfo.indexOf(":");
    if (colon >= 0) {
      user = userinfo.slice(0, colon);
      pass = userinfo.slice(colon + 1);
    }
    if (pass) {
      try {
        const decoded = decodeURIComponent(pass);
        const reEncoded = encodeURIComponent(decoded);
        pass = reEncoded;
      } catch (_) {
        pass = encodeURIComponent(pass);
      }
    }
    if (user) {
      try {
        const decoded = decodeURIComponent(user);
        user = encodeURIComponent(decoded);
      } catch (_) {
        user = encodeURIComponent(user);
      }
    }
    let query = "";
    let hostdb = hostdbquery;
    const q = hostdbquery.indexOf("?");
    if (q >= 0) {
      hostdb = hostdbquery.slice(0, q);
      query = hostdbquery.slice(q + 1);
    }
    let host = hostdb;
    let db = "";
    const slash = hostdb.indexOf("/");
    if (slash >= 0) {
      host = hostdb.slice(0, slash);
      db = hostdb.slice(slash + 1);
    }
    const params = new URLSearchParams(query || "");
    if (!params.has("retryWrites")) params.set("retryWrites", "true");
    if (!params.has("w")) params.set("w", "majority");
    if (!params.has("authSource")) params.set("authSource", "admin");
    if (!params.has("serverSelectionTimeoutMS")) params.set("serverSelectionTimeoutMS", "15000");
    if (!params.has("connectTimeoutMS")) params.set("connectTimeoutMS", "15000");
    if (!params.has("socketTimeoutMS")) params.set("socketTimeoutMS", "60000");
    if (!params.has("heartbeatFrequencyMS")) params.set("heartbeatFrequencyMS", "10000");
    if (!params.has("tls") && scheme === "mongodb+srv://") params.set("tls", "true");
    if (!params.has("appName")) params.set("appName", "wdrivers-server");
    params.delete("?");
    query = params.toString();
    const dbPart = db ? "/" + encodeURIComponent(db) : "";
    return scheme + user + (pass ? ":" + pass : "") + "@" + host + dbPart + "?" + query;
  } catch (_) {
    return raw;
  }
}

let mongoUri = process.env.MONGODB_URI;
try {
  mongoUri = normalizeMongoUri(mongoUri);
} catch (_) {}

if (mongoUri && mongoUri.includes("@")) {
  try {
    let u = mongoUri;
    const scheme = u.startsWith("mongodb+srv://") ? "mongodb+srv://" : "mongodb://";
    const rest = u.slice(scheme.length);
    const at = rest.lastIndexOf("@");
    if (at > 0) {
      let hostdbquery = rest.slice(at + 1);
      let hostdb = hostdbquery;
      const q = hostdbquery.indexOf("?");
      if (q >= 0) hostdb = hostdbquery.slice(0, q);
      const slash = hostdb.indexOf("/");
      if (slash < 0) {
        mongoUri = normalizeMongoUri(
          scheme + rest.slice(0, at + 1) + hostdb + "/wdrivers" + (q >= 0 ? hostdbquery.slice(q) : "")
        );
      } else {
        const dbName = hostdb.slice(slash + 1);
        if (!dbName || dbName === "admin" || dbName === "local" || dbName === "config") {
          mongoUri = normalizeMongoUri(
            scheme + rest.slice(0, at + 1) + hostdb.slice(0, slash) + "/wdrivers" + (q >= 0 ? hostdbquery.slice(q) : "")
          );
        }
      }
    }
  } catch (_) {}
}

// ── Override de base de datos para ENTORNO DE PRUEBAS (jamás en producción) ──
// Permite levantar el backend contra una DB de pruebas (p. ej. wdrivers_test)
// sin tocar la base de datos real. Uso:  TEST_DB_NAME=wdrivers_test npm run dev:test
function replaceDbName(uri, dbName) {
  if (!uri) return uri;
  const u = String(uri).trim();
  let scheme = "";
  if (u.startsWith("mongodb+srv://")) scheme = "mongodb+srv://";
  else if (u.startsWith("mongodb://")) scheme = "mongodb://";
  else return uri;
  let rest = u.slice(scheme.length);
  let query = "";
  const q = rest.indexOf("?");
  if (q >= 0) {
    query = rest.slice(q);
    rest = rest.slice(0, q);
  }
  const at = rest.lastIndexOf("@");
  const creds = at > 0 ? rest.slice(0, at + 1) : "";
  const hostdb = at > 0 ? rest.slice(at + 1) : rest;
  const slash = hostdb.indexOf("/");
  const host = slash >= 0 ? hostdb.slice(0, slash) : hostdb;
  return scheme + creds + host + "/" + dbName + query;
}

const PROTECTED_DB_NAMES = new Set(["admin", "local", "config"]);
let testDbName = "";
if (!getIsProd()) {
  testDbName = (process.env.TEST_DB_NAME || "").trim();
  if (testDbName) {
    if (PROTECTED_DB_NAMES.has(testDbName)) {
      console.error(`\n❌ TEST_DB_NAME no puede ser una base de datos protegida: "${testDbName}"\n`);
      process.exit(1);
    }
    mongoUri = replaceDbName(mongoUri, testDbName);
    console.log(`🧪 MODO PRUEBAS: usando base de datos "${testDbName}" (la base real NO se toca).`);
  }
}

if (!mongoUri) fail("MONGODB_URI", !getIsTest());

const adminUser = process.env.ADMIN_USER || "admin";
const adminPassword = process.env.ADMIN_PASSWORD;
if (getIsProd() && !adminPassword) fail("ADMIN_PASSWORD");

if (getIsProd()) {
  process.env.NODE_ENV = "production";
}

export const config = {
  get env() { return getIsProd() ? "production" : (process.env.NODE_ENV || "development"); },
  get isProd() { return getIsProd(); },
  get isTest() { return getIsTest(); },
  port: Number(process.env.PORT) || 4000,
  mongoUri,
  jwtSecret: jwtSecret || "dev_secret_change_me_ONLY_FOR_LOCAL_DEV_never_use_in_prod_0123456789",
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || "12h",
  jwtRefreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN || "90d",
  clientOrigin: (process.env.CLIENT_ORIGIN || "http://localhost:5173")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
  allowAnyOrigin: (process.env.CLIENT_ORIGIN || "").trim() === "*",
  rateLimitWindowMs: Number(process.env.RATE_LIMIT_WINDOW_MS || 15 * 60 * 1000),
  rateLimitMax: Number(process.env.RATE_LIMIT_MAX || 200),
  loginRateLimitMax: Number(process.env.LOGIN_RATE_LIMIT_MAX || 8),
  payloadLimit: process.env.PAYLOAD_LIMIT || "100kb",
  get admin() {
    const isProdNow = getIsProd();
    return {
      username: adminUser.toLowerCase().trim(),
      password: adminPassword || "Admin2024!",
      passwordMin: isProdNow ? 10 : 4,
    };
  },
  security: {
    noteMaxLength: 500,
    nameMaxLength: 100,
    phoneMaxLength: 30,
    plateMaxLength: 10,
    documentTypeMaxLength: 60,
    categoryMaxLength: 60,
    bulkOffDayMaxCars: 200,
  },
  nequi: {
    // Se activa solo si hay credenciales IMAP configuradas.
    get enabled() {
      return !!(process.env.NEQUI_IMAP_HOST && process.env.NEQUI_IMAP_USER && process.env.NEQUI_IMAP_PASS);
    },
    imapHost: process.env.NEQUI_IMAP_HOST || "",
    imapPort: Number(process.env.NEQUI_IMAP_PORT || 993),
    imapSecure: (process.env.NEQUI_IMAP_SECURE || "true") !== "false",
    imapUser: process.env.NEQUI_IMAP_USER || "",
    imapPass: process.env.NEQUI_IMAP_PASS || "",
    mailbox: process.env.NEQUI_IMAP_MAILBOX || "INBOX",
    fromFilter: process.env.NEQUI_MAIL_FROM || "",
    // Marcador OBLIGATORIO en el cuerpo del correo para considerarlo pago de un
    // conductor: la cuenta recibe otros ingresos, pero solo los conductores
    // tienen la llave (p. ej. @daniel2532) para enviar dinero a esta cuenta.
    // Se comparan varios marcadores separados por coma (basta que aparezca uno).
    matchFilter: (process.env.NEQUI_MAIL_MATCH || "@daniel2532")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    sinceDays: Number(process.env.NEQUI_MAIL_SINCE_DAYS || 14),
    syncEveryMs: Number(process.env.NEQUI_SYNC_EVERY_MS || 0),
  },
  notifications: {
    // Correo saliente (SMTP). Se activa solo si hay credenciales.
    get emailEnabled() {
      return !!(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
    },
    smtpHost: process.env.SMTP_HOST || "",
    smtpPort: Number(process.env.SMTP_PORT || 465),
    smtpSecure: (process.env.SMTP_SECURE || "true") !== "false",
    smtpUser: process.env.SMTP_USER || "",
    smtpPass: process.env.SMTP_PASS || "",
    emailFrom: process.env.SMTP_FROM || process.env.SMTP_USER || "",
    // Web Push (VAPID). Se activa solo si hay claves.
    get pushEnabled() {
      return !!(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);
    },
    vapidPublicKey: process.env.VAPID_PUBLIC_KEY || "",
    vapidPrivateKey: process.env.VAPID_PRIVATE_KEY || "",
    vapidSubject: process.env.VAPID_SUBJECT || "mailto:admin@wdrivers.app",
    // Push nativo iOS/Android (FCM). Se activa solo si hay credenciales de
    // servicio de Firebase (el JSON completo en la variable de entorno).
    get fcmEnabled() {
      return !!process.env.FIREBASE_SERVICE_ACCOUNT;
    },
    firebaseServiceAccount: process.env.FIREBASE_SERVICE_ACCOUNT || "",
    firebaseProjectId: process.env.FIREBASE_PROJECT_ID || "",
    // WhatsApp Cloud API (Meta). Se activa solo si hay token y número emisor.
    get whatsappEnabled() {
      return !!(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID);
    },
    whatsappToken: process.env.WHATSAPP_TOKEN || "",
    whatsappPhoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID || "",
    whatsappApiVersion: process.env.WHATSAPP_API_VERSION || "v21.0",
    // Plantilla aprobada (obligatoria para escribir fuera de la ventana de 24 h).
    whatsappTemplate: process.env.WHATSAPP_TEMPLATE || "",
    whatsappTemplateLang: process.env.WHATSAPP_TEMPLATE_LANG || "es",
    // Plantilla UTILITY con botones para iniciar la revisión paso a paso.
    whatsappCheckinTemplate: process.env.WHATSAPP_CHECKIN_TEMPLATE || "wdrivers_checkin_util",
    // Webhook entrante (agente conversacional). El verify token se define al
    // registrar el webhook en Meta; el app secret valida la firma X-Hub-Signature-256.
    whatsappVerifyToken: process.env.WHATSAPP_VERIFY_TOKEN || "",
    whatsappAppSecret: process.env.WHATSAPP_APP_SECRET || "",
    get whatsappWebhookEnabled() {
      return !!(process.env.WHATSAPP_VERIFY_TOKEN && this.whatsappEnabled);
    },
    // Telegram Bot API (canal alternativo). Se activa solo si hay token del bot.
    // Ventajas: sin ventana de 24 h, sin plantillas y botones inline persistentes.
    get telegramEnabled() {
      return !!process.env.TELEGRAM_BOT_TOKEN;
    },
    telegramBotToken: process.env.TELEGRAM_BOT_TOKEN || "",
    // Secreto opcional que Telegram devuelve en el header X-Telegram-Bot-Api-Secret-Token.
    telegramWebhookSecret: process.env.TELEGRAM_WEBHOOK_SECRET || "",
    // Chat id del admin (respaldo si no se configuró en Ajustes).
    telegramAdminChatId: process.env.TELEGRAM_ADMIN_CHAT_ID || "",
    // Zona horaria para el cálculo de mañana/tarde (Colombia por defecto).
    timezone: process.env.REMINDER_TZ || "America/Bogota",
    checkEveryMs: Number(process.env.REMINDER_CHECK_EVERY_MS || 5 * 60 * 1000),
    get enabled() { return this.emailEnabled || this.pushEnabled || this.fcmEnabled || this.whatsappEnabled || this.telegramEnabled; },
  },
};
