// Webhook oficial de WhatsApp Cloud API para Villas Boutique La Fortuna
import { generateBotReply } from "../src/gemini";
import {
  appendTurn,
  claimMessageId,
  getSession,
  linkTelegramMessageToPhone,
  saveSession,
  scheduleFollowup,
} from "../src/memory";
import {
  escapeHtml,
  sendAvailabilityAlert,
  sendGroupNote,
  sendPaymentReceiptAlert,
} from "../src/telegram";
import type { ApiRequest, ApiResponse } from "../src/types";
import {
  downloadWhatsAppMedia,
  sendTextMessage,
  sendVoiceNoteReply,
  sendWebsiteButton,
} from "../src/whatsapp";

// Mensajes breves de cortesía mientras el cliente espera confirmación
const SHORT_ACK_REGEX = /^(ok|okay|listo|gracias|muchas gracias|perfecto|pura vida|dale|bueno|excelente|genial|quedo atento|quedo atenta|thanks|thank you|great|sounds good|👍|🙏|👌)+[!.\s]*$/i;

// 24 horas en milisegundos para distinguir un "gracias" tras confirmar vs. una consulta nueva otro día
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

interface WhatsAppIncomingMessage {
  id: string;
  from: string;
  type: string;
  text?: { body?: string };
  audio?: { id: string };
  image?: { id: string; caption?: string };
  document?: { id: string; caption?: string; mime_type?: string; filename?: string };
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  // 1. Verificación GET del webhook de Meta
  if (req.method === "GET") {
    const mode = req.query["hub.mode"];
    const token = req.query["hub.verify_token"];
    const challenge = req.query["hub.challenge"];
    const expectedToken = (
      process.env.VERIFY_TOKEN ||
      process.env.WHATSAPP_VERIFY_TOKEN ||
      ""
    ).trim();

    if (mode === "subscribe" && token && token === expectedToken) {
      return res.status(200).send(challenge);
    }
    return res.status(403).send("Forbidden");
  }

  if (req.method !== "POST") {
    return res.status(405).send("Method Not Allowed");
  }

  try {
    const body = (typeof req.body === "string" ? JSON.parse(req.body) : req.body) as {
      entry?: Array<{
        changes?: Array<{
          value?: {
            messages?: WhatsAppIncomingMessage[];
            contacts?: Array<{ profile?: { name?: string } }>;
          };
        }>;
      }>;
    };

    const value = body?.entry?.[0]?.changes?.[0]?.value;
    const msg = value?.messages?.[0];

    // Ignorar notificaciones de estado (entregado, leído, etc.)
    if (!msg || !msg.from) {
      return res.status(200).json({ ok: true });
    }

    // Deduplicación: evita respuestas repetidas si Meta reintenta el mismo webhook
    const isFresh = await claimMessageId(msg.id);
    if (!isFresh) {
      return res.status(200).json({ ok: true, duplicate: true });
    }

    const phone = msg.from;
    const session = await getSession(phone);
    session.lastUserMessageAt = Date.now();

    // ------------------------------------------------------------------------
    // CASO A: Cliente envía IMAGEN o PDF mientras esperamos pago (comprobante SINPE)
    // Al recibir el comprobante, se detiene cualquier recordatorio de 5 minutos.
    // ------------------------------------------------------------------------
    const isMediaProof =
      (msg.type === "image" || msg.type === "document") &&
      (session.status === "awaiting_payment" || session.status === "verifying_payment");

    if (isMediaProof) {
      const mediaId = msg.type === "image" ? msg.image?.id : msg.document?.id;
      const caption = msg.type === "image" ? msg.image?.caption : msg.document?.caption;

      if (mediaId) {
        const media = await downloadWhatsAppMedia(mediaId);
        const tgMsgId = await sendPaymentReceiptAlert(session, media.buffer, media.mimeType, caption);
        if (tgMsgId) {
          await linkTelegramMessageToPhone(tgMsgId, phone);
        }

        const reply =
          session.language === "en"
            ? `Thank you${session.clientName ? `, ${session.clientName}` : ""}! I received your payment receipt. Give me a moment to verify it and send your booking confirmation.`
            : `¡Muchas gracias${session.clientName ? `, ${session.clientName}` : ""}! Ya recibí tu comprobante, dame un momento para verificar el pago y te envío tu confirmación.`;

        await sendTextMessage(phone, reply);
        session.status = "verifying_payment";
        session.paymentIssue = false; // Limpia cualquier aviso previo: ahora se está validando un comprobante nuevo
        session.lastBotMessageAt = Date.now();
        appendTurn(session, "user", `[Comprobante enviado]${caption ? " " + caption : ""}`);
        appendTurn(session, "model", reply);
        await saveSession(session);
        return res.status(200).json({ ok: true, flow: "receipt_forwarded" });
      }
    }

    // ------------------------------------------------------------------------
    // CASO B: Chat en espera de verificación o pago (evita que la IA interrumpa)
    // ------------------------------------------------------------------------
    if (
      session.status === "pending_availability" ||
      session.status === "awaiting_payment" ||
      session.status === "verifying_payment"
    ) {
      const incomingText =
        msg.type === "text"
          ? (msg.text?.body || "").trim()
          : msg.type === "image"
            ? (msg.image?.caption || "[Imagen]").trim()
            : `[${msg.type}]`;

      appendTurn(session, "user", incomingText);
      await saveSession(session);

      // Si el cliente solo dice "Gracias" o "Ok", no lo interrumpimos ni saturamos el chat
      if (incomingText && SHORT_ACK_REGEX.test(incomingText)) {
        return res.status(200).json({ ok: true, flow: "quiet_ack" });
      }

      // Si escribe una pregunta o comentario real mientras espera, lo reenviamos al grupo de Telegram
      const tgMsgId = await sendGroupNote(
        `💬 <b>Mensaje de ${escapeHtml(session.clientName || "Cliente")}</b> (+${phone})\n` +
          `<i>Estado: ${session.status}</i>\n\n` +
          `${escapeHtml(incomingText)}\n\n` +
          `<i>(Dale Responder/Reply a este mensaje para contestarle por WhatsApp, o escribí /liberar para devolverlo al bot)</i>`
      );
      if (tgMsgId) {
        await linkTelegramMessageToPhone(tgMsgId, phone);
      }

      return res.status(200).json({ ok: true, flow: "forwarded_to_telegram" });
    }

    // ------------------------------------------------------------------------
    // CASO C: Conversación normal atendida por Gemini (texto, audio o imagen)
    // ------------------------------------------------------------------------
    let userText = "";
    let mediaPart: { buffer: Buffer; mimeType: string } | undefined;
    let isVoiceInput = false;

    if (msg.type === "text") {
      userText = (msg.text?.body || "").trim();
    } else if (msg.type === "audio" && msg.audio?.id) {
      isVoiceInput = true;
      mediaPart = await downloadWhatsAppMedia(msg.audio.id);
      userText = "[Nota de voz del cliente]";
    } else if (msg.type === "image" && msg.image?.id) {
      mediaPart = await downloadWhatsAppMedia(msg.image.id);
      userText = (msg.image.caption || "[Imagen enviada por el cliente]").trim();
    } else if (msg.type === "document" && msg.document?.id) {
      userText = (msg.document.caption || "[Documento enviado por el cliente]").trim();
    } else {
      return res.status(200).json({ ok: true, ignoredType: msg.type });
    }

    // Si la reserva ya fue confirmada:
    // - Dentro de las primeras 24 horas (ej. el cliente dice "Gracias" o pregunta la ubicación),
    //   mantenemos followupSent = true para NO volver a mandar el recordatorio de 5 minutos.
    // - Si escribe otro día (> 24 h después), reiniciamos el ciclo para una posible reserva nueva.
    if (session.status === "confirmed") {
      const confirmedAgo = session.confirmedAt ? Date.now() - session.confirmedAt : 0;
      if (confirmedAgo > ONE_DAY_MS) {
        session.status = "browsing";
        session.followupSent = false;
        session.paymentIssue = false;
        session.paymentReceiver = null;
        session.booking = null;
      } else {
        session.followupSent = true;
      }
    }

    const decision = await generateBotReply(session, userText, mediaPart);

    // Actualizar perfil y datos de reserva detectados
    if (decision.clientName) session.clientName = decision.clientName;
    session.language = decision.language;
    if (decision.booking) session.booking = decision.booking;

    // Enviar respuesta principal (nota de voz solo si mandó audio y hay TTS configurado)
    let repliedWithVoice = false;
    if (isVoiceInput) {
      repliedWithVoice = await sendVoiceNoteReply(phone, decision.reply);
    }
    if (!repliedWithVoice) {
      await sendTextMessage(phone, decision.reply);
    }

    // Enviar botón de la página web solo si corresponde y no se ha enviado repetidamente
    if (decision.sendWebButton && !decision.requestAvailability) {
      await sendWebsiteButton(phone, session.language);
      session.webButtonSent = true;
    }

    // Guardar turno en el historial
    const now = Date.now();
    session.lastBotMessageAt = now;
    appendTurn(session, "user", userText);
    appendTurn(session, "model", decision.reply);

    // Si el cliente confirmó que quiere verificar disponibilidad, enviamos la alerta a Telegram
    if (decision.requestAvailability) {
      session.status = "pending_availability";
      session.paymentIssue = false;
      const tgMsgId = await sendAvailabilityAlert(session);
      if (tgMsgId) {
        await linkTelegramMessageToPhone(tgMsgId, phone);
      }
      await saveSession(session);
      return res.status(200).json({ ok: true, flow: "availability_requested" });
    }

    await saveSession(session);

    // Programar seguimiento único a los 5 minutos SOLO si está explorando y no tiene reserva confirmada
    if (!session.followupSent && session.status === "browsing") {
      await scheduleFollowup(phone, now);
    }

    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error("Error en webhook de WhatsApp:", err);
    // Respondemos 200 para evitar tormentas de reintentos de Meta
    return res.status(200).json({ ok: false });
  }
}
