// Cliente ligero de Gemini API vía REST (compatible con texto, notas de voz e imágenes)
import { SYSTEM_PROMPT } from "./prompts";
import type { BookingDraft, ChatSession, GeminiDecision, RefundRequestDraft } from "./types";

function getGeminiConfig() {
  const apiKey = (
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    ""
  ).trim();
  const model = (process.env.GEMINI_MODEL || "gemini-helium").trim();
  return { apiKey, model };
}

/**
 * Construye un resumen del estado actual de la sesión para que Gemini no repita preguntas ni saludos.
 */
function buildSessionContextBlock(session: ChatSession): string {
  const now = new Date();
  const todayCR = new Intl.DateTimeFormat("es-CR", {
    timeZone: "America/Costa_Rica",
    dateStyle: "full",
  }).format(now);
  const todayIsoCR = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Costa_Rica",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);

  const savedConfirmed = session.lastConfirmedBooking || (session.status === "confirmed" ? session.booking : null);

  return [
    "CONTEXTO ACTUAL DE ESTE CHAT (NO mencionar esto al cliente):",
    `- Fecha actual en Costa Rica: ${todayCR} (ISO: ${todayIsoCR})`,
    `- Nombre conocido del cliente: ${session.clientName || "Desconocido"}`,
    `- Idioma detectado: ${session.language}`,
    `- ¿Ya se envió el botón de la página web en este chat?: ${session.webButtonSent ? "SÍ (no volver a activar sendWebButton salvo que el cliente pida fotos o el enlace explícitamente)" : "NO"}`,
    `- Estado actual: ${session.status}`,
    `- Datos de reserva en curso: ${session.booking ? JSON.stringify(session.booking) : "Ninguno"}`,
    `- Última reserva confirmada guardada de este cliente: ${savedConfirmed ? JSON.stringify(savedConfirmed) : "Ninguna"}`,
    `- Solicitud de reembolso/reprogramación en curso: ${session.refundRequest ? JSON.stringify(session.refundRequest) : "Ninguna"}`,
  ].join("\n");
}

function cleanStr(val: unknown): string | null {
  if (typeof val !== "string") return null;
  const trimmed = val.trim();
  if (!trimmed || trimmed.toLowerCase() === "null") return null;
  return trimmed;
}

function cleanPosInt(val: unknown): number | null {
  return typeof val === "number" && Number.isFinite(val) && val > 0 ? Math.round(val) : null;
}

/**
 * Extrae y normaliza la respuesta JSON de Gemini con protecciones contra formato inesperado.
 */
function parseGeminiDecision(rawText: string, session: ChatSession): GeminiDecision {
  let cleaned = rawText.trim();
  cleaned = cleaned.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();

  try {
    const parsed = JSON.parse(cleaned) as Partial<GeminiDecision>;
    const bookingRaw = parsed.booking as Partial<BookingDraft> | null | undefined;
    const booking: BookingDraft | null = bookingRaw
      ? {
          cabin: cleanStr(bookingRaw.cabin) ?? session.booking?.cabin ?? null,
          checkIn: cleanStr(bookingRaw.checkIn) ?? session.booking?.checkIn ?? null,
          checkOut: cleanStr(bookingRaw.checkOut) ?? session.booking?.checkOut ?? null,
          nights: cleanPosInt(bookingRaw.nights) ?? session.booking?.nights ?? null,
          guests: cleanStr(bookingRaw.guests) ?? session.booking?.guests ?? null,
          estimatedTotalCRC: cleanPosInt(bookingRaw.estimatedTotalCRC) ?? session.booking?.estimatedTotalCRC ?? null,
          notes: cleanStr(bookingRaw.notes) ?? session.booking?.notes ?? null,
        }
      : session.booking;

    const prevRf = session.refundRequest;
    const rfRaw = parsed.refundRequest as Partial<RefundRequestDraft> | null | undefined;
    const refundRequest: RefundRequestDraft | null = rfRaw
      ? {
          originalCabin: cleanStr(rfRaw.originalCabin) ?? prevRf?.originalCabin ?? null,
          originalCheckIn: cleanStr(rfRaw.originalCheckIn) ?? prevRf?.originalCheckIn ?? null,
          originalCheckOut: cleanStr(rfRaw.originalCheckOut) ?? prevRf?.originalCheckOut ?? null,
          originalNights: cleanPosInt(rfRaw.originalNights) ?? prevRf?.originalNights ?? null,
          originalConfirmedByClient:
            typeof rfRaw.originalConfirmedByClient === "boolean"
              ? rfRaw.originalConfirmedByClient
              : Boolean(prevRf?.originalConfirmedByClient),
          reason: cleanStr(rfRaw.reason) ?? prevRf?.reason ?? null,
          wantsReschedule:
            typeof rfRaw.wantsReschedule === "boolean"
              ? rfRaw.wantsReschedule
              : Boolean(prevRf?.wantsReschedule || cleanStr(rfRaw.newCheckInIso) || cleanStr(rfRaw.newCheckIn)),
          newCabin: cleanStr(rfRaw.newCabin) ?? prevRf?.newCabin ?? null,
          newCheckIn: cleanStr(rfRaw.newCheckIn) ?? prevRf?.newCheckIn ?? null,
          newCheckOut: cleanStr(rfRaw.newCheckOut) ?? prevRf?.newCheckOut ?? null,
          newCheckInIso: cleanStr(rfRaw.newCheckInIso) ?? prevRf?.newCheckInIso ?? null,
          newCheckOutIso: cleanStr(rfRaw.newCheckOutIso) ?? prevRf?.newCheckOutIso ?? null,
          newNights: cleanPosInt(rfRaw.newNights) ?? prevRf?.newNights ?? null,
          calendarStatus: prevRf?.calendarStatus ?? null,
          alternativesSummary: prevRf?.alternativesSummary ?? null,
          notifiedAt: prevRf?.notifiedAt ?? null,
        }
      : prevRf;

    const sendRefundAlert = Boolean(parsed.sendRefundAlert);

    return {
      reply:
        (parsed.reply || "").trim() ||
        "¡Hola! ¿Qué tal? Somos Villas Boutique La Fortuna. ¿Con quién tengo el gusto y en qué te puedo servir?",
      clientName: cleanStr(parsed.clientName) ?? session.clientName,
      language: parsed.language === "en" ? "en" : "es",
      sendWebButton: sendRefundAlert ? false : Boolean(parsed.sendWebButton),
      requestAvailability: sendRefundAlert ? false : Boolean(parsed.requestAvailability),
      sendRefundAlert,
      booking,
      refundRequest,
    };
  } catch {
    return {
      reply:
        cleaned ||
        "¡Hola! ¿Qué tal? Somos Villas Boutique La Fortuna. ¿Con quién tengo el gusto y en qué te puedo servir?",
      clientName: session.clientName,
      language: session.language,
      sendWebButton: false,
      requestAvailability: false,
      sendRefundAlert: false,
      booking: session.booking,
      refundRequest: session.refundRequest,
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

  const contents: Array<{ role: "user" | "model"; parts: Array<Record<string, unknown>> }> =
    session.history.map((turn) => ({
      role: turn.role,
      parts: [{ text: turn.text }],
    }));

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
