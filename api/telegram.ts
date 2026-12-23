// Webhook de Telegram para controlar disponibilidad, SINPE y confirmaciones desde el grupo
import {
  appendTurn,
  getPhoneByTelegramMessage,
  getSession,
  linkTelegramMessageToPhone,
  saveSession,
} from "../src/memory";
import {
  answerCallbackQuery,
  calculatePaymentTerms,
  editTelegramMessageStatus,
  sendGroupNote,
  SINPE_ACCOUNTS,
} from "../src/telegram";
import type { ApiRequest, ApiResponse, PaymentReceiver } from "../src/types";
import { sendTextMessage } from "../src/whatsapp";

interface TelegramUpdate {
  callback_query?: {
    id: string;
    from: { first_name?: string; username?: string };
    data?: string;
    message?: {
      message_id: number;
      chat: { id: number };
      text?: string;
      caption?: string;
    };
  };
  message?: {
    message_id: number;
    from?: { first_name?: string; is_bot?: boolean };
    chat: { id: number };
    text?: string;
    reply_to_message?: {
      message_id: number;
    };
  };
}

function getSafeTelegramSecret(): string {
  // Telegram solo admite caracteres [A-Za-z0-9_-] en secret_token
  return (process.env.BOT_INTERNAL_SECRET || "").replace(/[^A-Za-z0-9_-]/g, "");
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method !== "POST") {
    return res.status(200).json({ ok: true, service: "telegram-webhook" });
  }

  // Validar token secreto si fue configurado en setWebhook
  const expectedSecret = getSafeTelegramSecret();
  const headerSecret = String(req.headers["x-telegram-bot-api-secret-token"] || "");
  if (expectedSecret && headerSecret && headerSecret !== expectedSecret) {
    return res.status(403).json({ ok: false, error: "Invalid secret token" });
  }

  const allowedChatId = (process.env.TELEGRAM_CHAT_ID || "").trim();
  const update = (typeof req.body === "string" ? JSON.parse(req.body) : req.body) as TelegramUpdate;

  try {
    // ------------------------------------------------------------------------
    // 1. BOTONES INTERACTIVOS (callback_query)
    // ------------------------------------------------------------------------
    if (update.callback_query) {
      const cq = update.callback_query;
      const chatId = cq.message?.chat?.id;
      const msgId = cq.message?.message_id;

      // Solo aceptamos acciones desde el grupo autorizado ("Alertas villas boutique")
      if (!chatId || !msgId || (allowedChatId && String(chatId) !== allowedChatId)) {
        await answerCallbackQuery(cq.id, "Grupo no autorizado.");
        return res.status(200).json({ ok: true });
      }

      const [action, phone] = (cq.data || "").split(":");
      if (!action || !phone) {
        await answerCallbackQuery(cq.id, "Acción inválida.");
        return res.status(200).json({ ok: true });
      }

      const actor = cq.from.first_name || cq.from.username || "Equipo";
      const session = await getSession(phone);
      const isEn = session.language === "en";
      const originalText = cq.message?.text || cq.message?.caption || "";
      const isCaption = Boolean(!cq.message?.text && cq.message?.caption);

      // --- A) DISPONIBLE: Enviar SINPE de Kendall o de Erick ---
      if (action === "av_k" || action === "av_e") {
        const receiver: PaymentReceiver = action === "av_k" ? "kendall" : "erick";
        const account = SINPE_ACCOUNTS[receiver];
        const payment = calculatePaymentTerms(session.booking);
        const cabinName = session.booking?.cabin || (isEn ? "your selected stay" : "la cabina consultada");
        const greeting = session.clientName ? (isEn ? `Great news, ${session.clientName}!` : `¡Excelente noticia, ${session.clientName}!`) : (isEn ? "Great news!" : "¡Excelente noticia!");

        const waMsg = isEn
          ? [
              `${greeting} *${cabinName}* is available for your dates.`,
              "",
              `To confirm your booking, payment is *${payment.labelEn}* via SINPE Móvil:`,
              `• *SINPE Móvil:* ${account.phoneDisplay}`,
              `• *Name:* ${account.holder}`,
              "",
              "⏳ *Important:* Your stay remains temporarily held for *30 to 60 minutes*. After that time, if payment has not been completed, it may be booked by another guest.",
              "",
              "Once you make the payment, please send the receipt right here so I can confirm your reservation.",
            ].join("\n")
          : [
              `${greeting} *${cabinName}* sí está disponible para tus fechas.`,
              "",
              `Para confirmar tu reserva, el pago es del *${payment.labelEs}* por SINPE Móvil:`,
              `• *SINPE Móvil:* ${account.phoneDisplay}`,
              `• *A nombre de:* ${account.holder}`,
              "",
              "⏳ *Importante:* Te mantenemos la cabina apartada de *30 a 60 minutos*. Pasado ese tiempo, si no se completa el pago, podría reservarla otra persona.",
              "",
              "Apenas realicés el pago, envianos el comprobante por este mismo chat para dejarte la reserva confirmada.",
            ].join("\n");

        await sendTextMessage(phone, waMsg);
        session.status = "awaiting_payment";
        session.paymentReceiver = receiver;
        session.lastBotMessageAt = Date.now();
        appendTurn(session, "model", waMsg);
        await saveSession(session);

        await answerCallbackQuery(cq.id, `Enviado SINPE de ${account.shortLabel}`);
        await editTelegramMessageStatus(
          chatId,
          msgId,
          originalText,
          `✅ Atendido por ${actor} — Disponible (SINPE ${account.shortLabel}: ${account.phoneDisplay}). Esperando comprobante (30-60 min).`,
          isCaption
        );
        return res.status(200).json({ ok: true });
      }

      // --- B) NO DISPONIBLE ---
      if (action === "noav") {
        const cabinName = session.booking?.cabin || (isEn ? "that stay" : "esa opción");
        const waMsg = isEn
          ? `Hi${session.clientName ? ` ${session.clientName}` : ""}, I checked and unfortunately *${cabinName}* is not available for those dates. Would you like me to check another date or recommend a similar option?`
          : `Hola${session.clientName ? ` ${session.clientName}` : ""}, ya revisé y lamentablemente *${cabinName}* no tiene disponibilidad para esas fechas. ¿Te gustaría probar otra fecha o que te recomiende una opción similar?`;

        await sendTextMessage(phone, waMsg);
        session.status = "browsing";
        session.paymentReceiver = null;
        session.lastBotMessageAt = Date.now();
        appendTurn(session, "model", waMsg);
        await saveSession(session);

        await answerCallbackQuery(cq.id, "Avisado al cliente como no disponible");
        await editTelegramMessageStatus(
          chatId,
          msgId,
          originalText,
          `❌ Atendido por ${actor} — Marcado como NO disponible. El bot volvió a quedar activo para ofrecer alternativas.`,
          isCaption
        );
        return res.status(200).json({ ok: true });
      }

      // --- C) PAGO VERIFICADO: Confirmar reserva final ---
      if (action === "py_ok") {
        const b = session.booking;
        const cabinName = b?.cabin || (isEn ? "Your boutique stay" : "Tu hospedaje");
        const datesLine = b?.checkIn
          ? `${b.checkIn}${b.checkOut ? ` → ${b.checkOut}` : ""}`
          : (isEn ? "As agreed" : "Según lo acordado");

        const waMsg = isEn
          ? [
              `🎉 *Booking Confirmed!* Thank you${session.clientName ? `, ${session.clientName}` : ""}.`,
              "",
              `• *Stay:* ${cabinName}`,
              `• *Dates:* ${datesLine}`,
              b?.guests ? `• *Guests:* ${b.guests}` : "",
              "• *Check-in:* 2:00 PM | *Check-out:* 11:00 AM",
              "• *Location:* Calle 468, 300 m north of Banco Nacional, La Fortuna, San Carlos.",
              "",
              "We look forward to welcoming you to Villas Boutique La Fortuna!",
            ]
              .filter(Boolean)
              .join("\n")
          : [
              `🎉 *¡Reserva confirmada!* Muchas gracias${session.clientName ? `, ${session.clientName}` : ""}.`,
              "",
              `• *Hospedaje:* ${cabinName}`,
              `• *Fechas:* ${datesLine}`,
              b?.guests ? `• *Personas:* ${b.guests}` : "",
              "• *Check-in:* 2:00 p. m. | *Check-out:* 11:00 a. m.",
              "• *Ubicación:* Calle 468, 300 m norte del Banco Nacional, La Fortuna de San Carlos.",
              "",
              "¡Te esperamos en Villas Boutique La Fortuna! Si necesitás algo antes de tu llegada, aquí seguimos.",
            ]
              .filter(Boolean)
              .join("\n");

        await sendTextMessage(phone, waMsg);
        session.status = "confirmed";
        session.lastBotMessageAt = Date.now();
        appendTurn(session, "model", waMsg);
        await saveSession(session);

        await answerCallbackQuery(cq.id, "¡Reserva confirmada en WhatsApp!");
        await editTelegramMessageStatus(
          chatId,
          msgId,
          originalText,
          `🎉 Confirmada por ${actor} — Recordá bloquear las fechas en Airbnb.`,
          isCaption
        );
        return res.status(200).json({ ok: true });
      }

      // --- D) DETALLE CON EL PAGO ---
      if (action === "py_no") {
        await answerCallbackQuery(cq.id, "Dale Responder (Reply) al comprobante para escribirle al cliente");
        const noteId = await sendGroupNote(
          `⚠️ ${actor} marcó un detalle con el pago de <b>${session.clientName || phone}</b>.\n` +
            `Dale <b>Responder (Reply)</b> a este mensaje o al comprobante con el texto exacto que querés enviarle por WhatsApp.`
        );
        if (noteId) {
          await linkTelegramMessageToPhone(noteId, phone);
        }
        return res.status(200).json({ ok: true });
      }

      await answerCallbackQuery(cq.id, "Listo.");
      return res.status(200).json({ ok: true });
    }

    // ------------------------------------------------------------------------
    // 2. RESPUESTAS DIRECTAS DESDE EL GRUPO (Reply a una ficha → WhatsApp cliente)
    // ------------------------------------------------------------------------
    if (update.message && !update.message.from?.is_bot && update.message.reply_to_message) {
      const chatId = update.message.chat.id;
      if (allowedChatId && String(chatId) !== allowedChatId) {
        return res.status(200).json({ ok: true });
      }

      const replyText = (update.message.text || "").trim();
      if (!replyText) return res.status(200).json({ ok: true });

      const phone = await getPhoneByTelegramMessage(update.message.reply_to_message.message_id);
      if (!phone) {
        return res.status(200).json({ ok: true });
      }

      const session = await getSession(phone);

      // Comando /liberar devuelve el chat al bot de IA sin escribirle al cliente
      if (replyText.toLowerCase() === "/liberar") {
        session.status = "browsing";
        await saveSession(session);
        await sendGroupNote(`🤖 Chat de <b>${session.clientName || phone}</b> devuelto al bot automático.`);
        return res.status(200).json({ ok: true });
      }

      // Enviar texto manual escrito en Telegram directamente al WhatsApp del cliente
      await sendTextMessage(phone, replyText);
      session.lastBotMessageAt = Date.now();
      appendTurn(session, "model", replyText);
      await saveSession(session);

      // Vinculamos también el nuevo mensaje para permitir seguir el hilo con Reply
      await linkTelegramMessageToPhone(update.message.message_id, phone);
      await sendGroupNote(`📤 Enviado a <b>${session.clientName || phone}</b> en WhatsApp.`);

      return res.status(200).json({ ok: true });
    }

    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error("Error en webhook de Telegram:", err);
    return res.status(200).json({ ok: false });
  }
}
