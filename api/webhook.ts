// Webhook oficial de WhatsApp Cloud API para Villas Boutique La Fortuna
import {
  checkRescheduleAvailability,
  formatIsoShort,
  isValidIsoDate,
  type RescheduleCheckResult,
} from "../src/calendar";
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
  formatCRC,
  sendAvailabilityAlert,
  sendGroupNote,
  sendPaymentReceiptAlert,
  sendRefundAlert,
} from "../src/telegram";
import type { ApiRequest, ApiResponse, LanguageCode } from "../src/types";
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

/**
 * Redacta el texto de WhatsApp combinando el resultado real del calendario iCal
 * cuando el cliente solicitó mover su reserva dentro de un flujo de reembolso/reprogramación.
 */
function buildRefundCalendarReply(
  clientName: string | null,
  lang: LanguageCode,
  check: RescheduleCheckResult
): string {
  const isEn = lang === "en";
  const hi = clientName ? (isEn ? `Thank you, ${clientName}. ` : `Gracias, ${clientName}. `) : "";
  const reqRange = isEn
    ? `${formatIsoShort(check.requestedCheckInIso, "en")} to ${formatIsoShort(check.requestedCheckOutIso, "en")}`
    : `del ${formatIsoShort(check.requestedCheckInIso, "es")} al ${formatIsoShort(check.requestedCheckOutIso, "es")}`;

  if (check.status === "available") {
    return isEn
      ? `${hi}I checked our calendar for *${check.cabinName}* (${reqRange}) and those dates appear available. I've sent your request and reason to management for final validation — I'll confirm right here as soon as they review it.`
      : `${hi}Revisé el calendario de *${check.cabinName}* (${reqRange}) y esas fechas aparecen disponibles. Ya envié tu solicitud y el motivo a los jefes para validación final; apenas me confirmen te aviso por aquí.`;
  }

  if (check.status === "unavailable") {
    const lines: string[] = [
      isEn
        ? `${hi}I've already sent your request and reason to management for review. However, *${check.cabinName}* is currently booked for ${reqRange}.`
        : `${hi}Ya pasé tu solicitud y el motivo a los jefes para validarlo. Eso sí, *${check.cabinName}* aparece ocupada ${reqRange}.`,
    ];

    if (check.nearbyDates.length > 0) {
      const list = check.nearbyDates.map((d) => `• ${d.label}`).join("\n");
      lines.push(
        isEn
          ? `\n📅 *Nearby available dates in ${check.cabinName}:*\n${list}`
          : `\n📅 *Fechas cercanas disponibles en ${check.cabinName}:*\n${list}`
      );
    }

    if (check.similarCabins.length > 0) {
      const list = check.similarCabins
        .map((c) => `• *${c.name}* (${formatCRC(c.priceCRC)}/${isEn ? "night" : "noche"})`)
        .join("\n");
      lines.push(
        isEn
          ? `\n🏡 *Similar stays available for ${reqRange}:*\n${list}`
          : `\n🏡 *Opciones similares disponibles ${reqRange}:*\n${list}`
      );
    }

    lines.push(
      isEn
        ? "\nWould any of these options work for you so I can include it in your request?"
        : "\n¿Te serviría alguna de estas opciones (u otra fecha) para dejársela lista a los jefes?"
    );

    return lines.join("\n");
  }

  // Sin calendario iCal conectado aún (Villa Romántica, Green Buddha, Firebush) o error temporal
  return isEn
    ? `${hi}I've forwarded your request, your reason, and the dates you're interested in (${reqRange} for *${check.cabinName}*) to management so they can verify availability and validate the change. I'll get back to you shortly.`
    : `${hi}Ya envié tu solicitud, el motivo y las fechas que buscás (${reqRange} para *${check.cabinName}*) a los jefes para verificar disponibilidad y validarlo. Apenas me respondan te aviso por aquí.`;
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

    if (!msg || !msg.from) {
      return res.status(200).json({ ok: true });
    }

    const isFresh = await claimMessageId(msg.id);
    if (!isFresh) {
      return res.status(200).json({ ok: true, duplicate: true });
    }

    const phone = msg.from;
    const session = await getSession(phone);
    session.lastUserMessageAt = Date.now();

    // ------------------------------------------------------------------------
    // CASO A: Cliente envía IMAGEN o PDF mientras esperamos pago (comprobante SINPE)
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
        session.paymentIssue = false;
        session.lastBotMessageAt = Date.now();
        appendTurn(session, "user", `[Comprobante enviado]${caption ? " " + caption : ""}`);
        appendTurn(session, "model", reply);
        await saveSession(session);
        return res.status(200).json({ ok: true, flow: "receipt_forwarded" });
      }
    }

    // ------------------------------------------------------------------------
    // CASO B: Chat en espera de verificación, pago o revisión de reembolso por jefes
    // ------------------------------------------------------------------------
    if (
      session.status === "pending_availability" ||
      session.status === "awaiting_payment" ||
      session.status === "verifying_payment" ||
      session.status === "pending_refund_review"
    ) {
      const incomingText =
        msg.type === "text"
          ? (msg.text?.body || "").trim()
          : msg.type === "image"
            ? (msg.image?.caption || "[Imagen]").trim()
            : `[${msg.type}]`;

      appendTurn(session, "user", incomingText);
      await saveSession(session);

      if (incomingText && SHORT_ACK_REGEX.test(incomingText)) {
        return res.status(200).json({ ok: true, flow: "quiet_ack" });
      }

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
    // - Guardamos lastConfirmedBooking para no perder nunca la villa/fechas asignadas si pide reembolso días después.
    // - Pasadas 24 h reiniciamos el ciclo normal de consultas nuevas sin borrar lastConfirmedBooking.
    if (session.status === "confirmed") {
      if (session.booking && !session.lastConfirmedBooking) {
        session.lastConfirmedBooking = { ...session.booking };
      }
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

    // Actualizar perfil, borrador de reserva y borrador de reembolso
    if (decision.clientName) session.clientName = decision.clientName;
    session.language = decision.language;
    if (decision.booking) session.booking = decision.booking;
    if (decision.refundRequest) session.refundRequest = decision.refundRequest;

    // ------------------------------------------------------------------------
    // FLUJO DE REEMBOLSO / REPROGRAMACIÓN (con chequeo real en calendario iCal)
    // ------------------------------------------------------------------------
    if (decision.sendRefundAlert && session.refundRequest) {
      const rf = session.refundRequest;
      const saved = session.lastConfirmedBooking || session.booking;
      const targetCabin = rf.newCabin || rf.originalCabin || saved?.cabin || null;

      let checkResult: RescheduleCheckResult | null = null;
      let finalReply = decision.reply;

      if (isValidIsoDate(rf.newCheckInIso)) {
        const fallbackNights = rf.newNights || rf.originalNights || saved?.nights || 1;
        checkResult = await checkRescheduleAvailability(
          targetCabin,
          rf.newCheckInIso,
          rf.newCheckOutIso,
          fallbackNights,
          session.language
        );

        rf.calendarStatus = checkResult.status;
        rf.newCheckOutIso = checkResult.requestedCheckOutIso;
        rf.newNights = checkResult.nights;
        if (!rf.newCabin && checkResult.cabinName) {
          rf.newCabin = checkResult.cabinName;
        }
        if (checkResult.status === "unavailable") {
          const parts: string[] = [];
          if (checkResult.nearbyDates.length) {
            parts.push(`Fechas cercanas: ${checkResult.nearbyDates.map((d) => d.label).join(", ")}`);
          }
          if (checkResult.similarCabins.length) {
            parts.push(`Villas similares: ${checkResult.similarCabins.map((c) => c.name).join(", ")}`);
          }
          rf.alternativesSummary = parts.join(" | ") || null;
        } else {
          rf.alternativesSummary = null;
        }

        finalReply = buildRefundCalendarReply(session.clientName, session.language, checkResult);
      }

      // Responder al cliente por WhatsApp
      let repliedWithVoice = false;
      if (isVoiceInput) {
        repliedWithVoice = await sendVoiceNoteReply(phone, finalReply);
      }
      if (!repliedWithVoice) {
        await sendTextMessage(phone, finalReply);
      }

      const now = Date.now();
      rf.notifiedAt = now;
      session.refundRequest = rf;
      session.lastBotMessageAt = now;
      session.followupSent = true; // No enviar recordatorio comercial de 5 min en casos de reembolso
      appendTurn(session, "user", userText);
      appendTurn(session, "model", finalReply);

      // Si la fecha solicitada estaba ocupada y ofrecimos alternativas, dejamos el bot activo ("browsing")
      // para que pueda validar la siguiente opción que elija el cliente; en los demás casos pausamos para los jefes.
      if (checkResult?.status === "unavailable") {
        session.status = "browsing";
      } else {
        session.status = "pending_refund_review";
      }

      const tgMsgId = await sendRefundAlert(session, checkResult);
      if (tgMsgId) {
        await linkTelegramMessageToPhone(tgMsgId, phone);
      }

      await saveSession(session);
      return res.status(200).json({ ok: true, flow: "refund_alert_sent", calendarStatus: checkResult?.status ?? null });
    }

    // Enviar respuesta principal normal
    let repliedWithVoice = false;
    if (isVoiceInput) {
      repliedWithVoice = await sendVoiceNoteReply(phone, decision.reply);
    }
    if (!repliedWithVoice) {
      await sendTextMessage(phone, decision.reply);
    }

    if (decision.sendWebButton && !decision.requestAvailability && !session.refundRequest) {
      await sendWebsiteButton(phone, session.language);
      session.webButtonSent = true;
    }

    const now = Date.now();
    session.lastBotMessageAt = now;
    appendTurn(session, "user", userText);
    appendTurn(session, "model", decision.reply);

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

    // Programar seguimiento único a los 5 minutos SOLO si está explorando (nunca en reembolso/reprogramación)
    if (!session.followupSent && session.status === "browsing" && !session.refundRequest) {
      await scheduleFollowup(phone, now);
    }

    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error("Error en webhook de WhatsApp:", err);
    return res.status(200).json({ ok: false });
  }
}
