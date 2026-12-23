// Cliente ligero de Gemini API vía REST (compatible con texto, notas de voz e imágenes)
import { SYSTEM_PROMPT } from "./prompts";
import type { BookingDraft, ChatSession, GeminiDecision } from "./types";

function getGeminiConfig() {
  const apiKey = (
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    ""
  ).trim();
  const model = (process.env.GEMINI_MODEL || "gemini-2.5-flash").trim();
  return { apiKey, model };
}

/**
 * Construye un resumen del estado actual de la sesión para que Gemini no repita preguntas ni saludos.
 */
function buildSessionContextBlock(session: ChatSession): string {
  const todayCR = new Intl.DateTimeFormat("es-CR", {
    timeZone: "America/Costa_Rica",
    dateStyle: "full",
  }).format(new Date());

  return [
    "CONTEXTO ACTUAL DE ESTE CHAT (NO mencionar esto al cliente):",
    `- Fecha actual en Costa Rica: ${todayCR}`,
    `- Nombre conocido del cliente: ${session.clientName || "Desconocido"}`,
    `- Idioma detectado: ${session.language}`,
    `- ¿Ya se envió el botón de la página web en este chat?: ${session.webButtonSent ? "SÍ (no volver a activar sendWebButton salvo que el cliente pida fotos o el enlace explícitamente)" : "NO"}`,
    `- Estado actual: ${session.status}`,
    `- Datos de reserva acumulados hasta ahora: ${session.booking ? JSON.stringify(session.booking) : "Ninguno"}`,
  ].join("\n");
}

/**
 * Extrae y normaliza la respuesta JSON de Gemini con protecciones contra formato inesperado.
 */
function parseGeminiDecision(rawText: string, session: ChatSession): GeminiDecision {
  let cleaned = rawText.trim();
  // Quitar bloques ```json ... ``` si aparecieran
  cleaned = cleaned.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();

  try {
    const parsed = JSON.parse(cleaned) as Partial<GeminiDecision>;
    const bookingRaw = parsed.booking as Partial<BookingDraft> | null | undefined;
    const booking: BookingDraft | null = bookingRaw
      ? {
          cabin: bookingRaw.cabin ?? session.booking?.cabin ?? null,
          checkIn: bookingRaw.checkIn ?? session.booking?.checkIn ?? null,
          checkOut: bookingRaw.checkOut ?? session.booking?.checkOut ?? null,
          nights: typeof bookingRaw.nights === "number" && bookingRaw.nights > 0 ? Math.round(bookingRaw.nights) : (session.booking?.nights ?? null),
          guests: bookingRaw.guests ?? session.booking?.guests ?? null,
          estimatedTotalCRC:
            typeof bookingRaw.estimatedTotalCRC === "number" && bookingRaw.estimatedTotalCRC > 0
              ? Math.round(bookingRaw.estimatedTotalCRC)
              : (session.booking?.estimatedTotalCRC ?? null),
          notes: bookingRaw.notes ?? session.booking?.notes ?? null,
        }
      : session.booking;

    return {
      reply: (parsed.reply || "").trim() || "¡Hola! ¿Qué tal? Somos Villas Boutique La Fortuna. ¿Con quién tengo el gusto y en qué te puedo servir?",
      clientName: parsed.clientName ? String(parsed.clientName).trim() : session.clientName,
      language: parsed.language === "en" ? "en" : "es",
      sendWebButton: Boolean(parsed.sendWebButton),
      requestAvailability: Boolean(parsed.requestAvailability),
      booking,
    };
  } catch {
    return {
      reply: cleaned || "¡Hola! ¿Qué tal? Somos Villas Boutique La Fortuna. ¿Con quién tengo el gusto y en qué te puedo servir?",
      clientName: session.clientName,
      language: session.language,
      sendWebButton: false,
      requestAvailability: false,
      booking: session.booking,
    };
  }
}

export interface IncomingMediaPart {
  buffer: Buffer;
  mimeType: string;
}

/**
 * Genera la respuesta estructurada de Gemini usando el historial de la sesión y el mensaje actual.
 */
export async function generateBotReply(
  session: ChatSession,
  userText: string,
  media?: IncomingMediaPart
): Promise<GeminiDecision> {
  const { apiKey, model } = getGeminiConfig();
  if (!apiKey) {
    throw new Error("Falta GEMINI_API_KEY en las variables de entorno de Vercel.");
  }

  // Convertimos el historial previo al formato de contenidos de Gemini
  const contents: Array<{ role: "user" | "model"; parts: Array<Record<string, unknown>> }> =
    session.history.map((turn) => ({
      role: turn.role,
      parts: [{ text: turn.text }],
    }));

  // Agregamos el mensaje actual (texto y/o audio/imagen)
  const currentParts: Array<Record<string, unknown>> = [];
  if (media) {
    currentParts.push({
      inline_data: {
        mime_type: media.mimeType,
        data: media.buffer.toString("base64"),
      },
    });
  }
  currentParts.push({
    text:
      userText.trim() ||
      (media?.mimeType.startsWith("audio/")
        ? "El cliente envió esta nota de voz. Escuchala y respondé de forma breve y natural."
        : "El cliente envió esta imagen. Respondé de forma breve y útil."),
  });

  contents.push({ role: "user", parts: currentParts });

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;

  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      system_instruction: {
        parts: [{ text: `${SYSTEM_PROMPT}\n\n${buildSessionContextBlock(session)}` }],
      },
      contents,
      generationConfig: {
        temperature: 0.35,
        responseMimeType: "application/json",
      },
    }),
  });

  if (!res.ok) {
    const errBody = await res.text();
    console.error("Error Gemini API:", res.status, errBody);
    throw new Error(`Gemini HTTP ${res.status}`);
  }

  const data = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };

  const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text || "";
  return parseGeminiDecision(rawText, session);
}
