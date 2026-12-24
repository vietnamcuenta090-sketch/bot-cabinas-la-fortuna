// Gestión de memoria persistente en Upstash Redis y recordatorio de 5 min con Upstash QStash
import type { ChatSession, ChatTurn } from "./types";

const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 días de memoria por cliente
const DEDUP_TTL_SECONDS = 60 * 60 * 24;       // 24 horas para evitar mensajes duplicados de Meta
const TG_MAP_TTL_SECONDS = 60 * 60 * 24 * 7;  // 7 días para vincular respuestas en Telegram con el cliente
const MAX_HISTORY_TURNS = 14;                 // Historial reciente para mantener contexto sin gastar tokens de más

function getRedisConfig() {
  const url = (process.env.UPSTASH_REDIS_REST_URL || "").trim().replace(/\/+$/, "");
  const token = (process.env.UPSTASH_REDIS_REST_TOKEN || "").trim();
  return { url, token };
}

/**
 * Ejecuta un comando individual contra Upstash Redis vía HTTP REST (sin librerías externas).
 */
async function redisCommand<T = unknown>(command: Array<string | number>): Promise<T | null> {
  const { url, token } = getRedisConfig();
  if (!url || !token) {
    console.warn("Upstash Redis no configurado: faltan UPSTASH_REDIS_REST_URL o UPSTASH_REDIS_REST_TOKEN.");
    return null;
  }

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(command),
    });

    if (!res.ok) {
      console.error("Error Upstash Redis:", res.status, await res.text());
      return null;
    }

    const data = (await res.json()) as { result?: T; error?: string };
    if (data.error) {
      console.error("Error comando Redis:", data.error);
      return null;
    }
    return (data.result ?? null) as T | null;
  } catch (err) {
    console.error("Excepción consultando Upstash Redis:", err);
    return null;
  }
}

/**
 * Crea una sesión limpia para un número de WhatsApp nuevo.
 */
export function createEmptySession(phone: string): ChatSession {
  const now = Date.now();
  return {
    phone,
    clientName: null,
    language: "es",
    status: "browsing",
    paymentReceiver: null,
    paymentIssue: false,
    confirmedAt: null,
    booking: null,
    history: [],
    webButtonSent: false,
    followupSent: false,
    lastUserMessageAt: 0,
    lastBotMessageAt: 0,
    updatedAt: now,
  };
}

/**
 * Obtiene la sesión actual de un cliente desde Redis (o crea una nueva si no existe).
 */
export async function getSession(phone: string): Promise<ChatSession> {
  const raw = await redisCommand<string>(["GET", `session:${phone}`]);
  if (!raw) return createEmptySession(phone);

  try {
    const parsed = JSON.parse(raw) as Partial<ChatSession>;
    return {
      ...createEmptySession(phone),
      ...parsed,
      phone,
      paymentIssue: Boolean(parsed.paymentIssue),
      confirmedAt: typeof parsed.confirmedAt === "number" ? parsed.confirmedAt : null,
      history: Array.isArray(parsed.history) ? parsed.history : [],
    };
  } catch {
    return createEmptySession(phone);
  }
}

/**
 * Guarda la sesión actualizada en Redis recortando el historial al máximo configurado.
 */
export async function saveSession(session: ChatSession): Promise<void> {
  const trimmed: ChatSession = {
    ...session,
    history: session.history.slice(-MAX_HISTORY_TURNS),
    updatedAt: Date.now(),
  };
  await redisCommand(["SET", `session:${session.phone}`, JSON.stringify(trimmed), "EX", SESSION_TTL_SECONDS]);
}

/**
 * Agrega un turno (usuario o bot) al historial en memoria.
 */
export function appendTurn(session: ChatSession, role: ChatTurn["role"], text: string): void {
  const clean = text.trim();
  if (!clean) return;
  session.history.push({
    role,
    text: clean.slice(0, 1200),
    timestamp: Date.now(),
  });
  if (session.history.length > MAX_HISTORY_TURNS) {
    session.history = session.history.slice(-MAX_HISTORY_TURNS);
  }
}

/**
 * Evita responder dos veces al mismo mensaje cuando Meta reintenta un webhook.
 * Devuelve true si es un mensaje NUEVO, false si ya fue procesado.
 */
export async function claimMessageId(messageId: string): Promise<boolean> {
  if (!messageId) return true;
  const result = await redisCommand<string>(["SET", `wamid:${messageId}`, "1", "EX", DEDUP_TTL_SECONDS, "NX"]);
  // Si Redis no está disponible (result null), permitimos procesar para no dejar al cliente sin respuesta
  if (result === null && (!process.env.UPSTASH_REDIS_REST_URL || !process.env.UPSTASH_REDIS_REST_TOKEN)) {
    return true;
  }
  return result === "OK";
}

/**
 * Vincula el ID de un mensaje enviado en el grupo de Telegram con el teléfono del cliente en WhatsApp.
 * Permite que Kendall o Erick respondan (Reply) en Telegram y el bot le escriba al cliente.
 */
export async function linkTelegramMessageToPhone(telegramMessageId: number, phone: string): Promise<void> {
  await redisCommand(["SET", `tgmsg:${telegramMessageId}`, phone, "EX", TG_MAP_TTL_SECONDS]);
}

/**
 * Busca a qué teléfono de WhatsApp corresponde un mensaje de Telegram al que se le dio Reply.
 */
export async function getPhoneByTelegramMessage(telegramMessageId: number): Promise<string | null> {
  return await redisCommand<string>(["GET", `tgmsg:${telegramMessageId}`]);
}

/**
 * Programa el chequeo de seguimiento a los 5 minutos en Upstash QStash.
 * El endpoint /api/followup verificará el estado de la reserva y garantizará que no se envíe tras pagos válidos.
 */
export async function scheduleFollowup(phone: string, expectedBotMessageAt: number): Promise<void> {
  const qstashUrl = (process.env.QSTASH_URL || "https://qstash-us-east-1.upstash.io").trim().replace(/\/+$/, "");
  const qstashToken = (process.env.QSTASH_TOKEN || "").trim();
  const baseUrl = (process.env.WEBSITE_URL || "https://villas-boutique-la-fortuna.vercel.app").trim().replace(/\/+$/, "");
  const secret = (process.env.BOT_INTERNAL_SECRET || "").trim();

  if (!qstashToken) {
    console.warn("QStash no configurado: falta QSTASH_TOKEN.");
    return;
  }

  const destination = `${baseUrl}/api/followup`;

  try {
    const res = await fetch(`${qstashUrl}/v2/publish/${destination}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${qstashToken}`,
        "Content-Type": "application/json",
        "Upstash-Delay": "5m",
        "Upstash-Retries": "1",
        "Upstash-Forward-x-bot-secret": secret,
      },
      body: JSON.stringify({
        phone,
        expectedBotMessageAt,
        secret,
      }),
    });

    if (!res.ok) {
      console.error("Error programando seguimiento en QStash:", res.status, await res.text());
    }
  } catch (err) {
    console.error("Excepción al llamar a QStash:", err);
  }
}
