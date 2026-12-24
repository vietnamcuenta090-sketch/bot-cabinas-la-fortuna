// Webhook de Telegram para controlar disponibilidad, SINPE, confirmaciones y envío de texto/imágenes/PDFs al cliente
import {
  appendTurn,
  getPhoneByTelegramMessage,
  getSession,
  linkTelegramMessageToPhone,
  saveSession,
  scheduleFollowup,
} from "../src/memory";
import {
  answerCallbackQuery,
  calculatePaymentTerms,
  downloadTelegramFile,
  editTelegramMessageStatus,
  escapeHtml,
  sendGroupNote,
  SINPE_ACCOUNTS,
} from "../src/telegram";
import type { ApiRequest, ApiResponse, PaymentReceiver } from "../src/types";
import {
  sendDocumentMessage,
  sendImageMessage,
  sendTextMessage,
} from "../src/whatsapp";

interface TelegramPhotoSize {
  file_id: string;
  width: number;
  height: number;
  file_size?: number;
}

interface TelegramDocument {
  file_id: string;
  file_name?: string;
  mime_type?: string;
  file_size?: number;
}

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
    caption?: string;
    photo?: TelegramPhotoSize[];
    document?: TelegramDocument;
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
        const greeting = session.clientName
          ? (isEn ? `Great news, ${session.clientName}!` : `¡Excelente noticia, ${session.clientName}!`)
          : (isEn ? "Great news!" : "¡Excelente noticia!");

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
        session.paymentIssue = false;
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

      // --- B) NO DISPONIBLE: Avisa al cliente y permite recordatorio a los 5 min si no contesta ---
      if (action === "noav") {
        const cabinName = session.booking?.cabin || (isEn ? "that stay" : "esa opción");
        const waMsg = isEn
          ? `Hi${session.clientName ? ` ${session.clientName}` : ""}, I checked and unfortunately *${cabinName}* is not available for those dates. Would you like me to check another date or recommend a similar option?`
          : `Hola${session.clientName ? ` ${session.clientName}` : ""}, ya revisé y lamentablemente *${cabinName}* no tiene disponibilidad para esas fechas. ¿Te gustaría probar otra fecha o que te recomiende una opción similar?`;

        await sendTextMessage(phone, waMsg);
        const now = Date.now();
        session.status = "browsing";
        session.paymentReceiver = null;
        session.paymentIssue = false;
        session.followupSent = false; // Permite enviar seguimiento en 5 min si el cliente no contesta
        session.lastBotMessageAt = now;
        appendTurn(session, "model", waMsg);
        await saveSession(session);

        await scheduleFollowup(phone, now);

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

      // --- C) PAGO VERIFICADO: Confirmar reserva final y bloquear recordatorio de 5 min ---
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
        const now = Date.now();
        session.status = "confirmed";
        session.paymentIssue = false;
        session.followupSent = true; // Bloquea por completo el recordatorio de 5 minutos
        session.confirmedAt = now;
        session.lastBotMessageAt = now;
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

      // --- D) DETALLE CON EL PAGO (comprobante falso / no ingresó): reactiva opción de seguimiento a 5 min ---
      if (action === "py_no") {
        session.status = "awaiting_payment";
        session.paymentIssue = true;
        session.followupSent = false; // Permite enviar recordatorio a los 5 min después de avisarle al cliente
        await saveSession(session);

        await answerCallbackQuery(cq.id, "Dale Responder (Reply) al comprobante para escribirle al cliente");
        const noteId = await sendGroupNote(
          `⚠️ ${escapeHtml(actor)} marcó un detalle con el pago de <b>${escapeHtml(session.clientName || phone)}</b>.\n` +
            `Dale <b>Responder (Reply)</b> a este mensaje o al comprobante con el texto, foto o PDF que querés enviarle por WhatsApp.`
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
    // 2. RESPUESTAS DIRECTAS DESDE EL GRUPO (Reply con texto, foto o PDF → WhatsApp)
    // ------------------------------------------------------------------------
    if (update.message && !update.message.from?.is_bot && update.message.reply_to_message) {
      const msg = update.message;
      const replyToMessageId = update.message.reply_to_message.message_id;
      const chatId = msg.chat.id;
      if (allowedChatId && String(chatId) !== allowedChatId) {
        return res.status(200).json({ ok: true });
      }

      const phone = await getPhoneByTelegramMessage(replyToMessageId);
      if (!phone) {
        return res.status(200).json({ ok: true });
      }

      const session = await getSession(phone);
      const clientLabel = escapeHtml(session.clientName || phone);
      const replyText = (msg.text || "").trim();
      const caption = (msg.caption || "").trim();

      // --- Comando /liberar: devuelve el chat al bot automático ---
      if (replyText.toLowerCase() === "/liberar") {
        session.status = "browsing";
        session.paymentIssue = false;
        await saveSession(session);
        const noteId = await sendGroupNote(`🤖 Chat de <b>${clientLabel}</b> devuelto al bot automático.`);
        if (noteId) await linkTelegramMessageToPhone(noteId, phone);
        return res.status(200).json({ ok: true });
      }

      // --- A) Reply con FOTO (imagen comprimida de Telegram) ---
      if (msg.photo && msg.photo.length > 0) {
        const bestPhoto = msg.photo[msg.photo.length - 1];
        const file = await downloadTelegramFile(bestPhoto.file_id, "image/jpeg", "imagen.jpg");

        if (!file) {
          await sendGroupNote(`⚠️ No pude descargar la imagen desde Telegram para <b>${clientLabel}</b>.`);
          return res.status(200).json({ ok: true });
        }

        const sent = await sendImageMessage(phone, file.buffer, file.mimeType, caption, file.filename);
        if (!sent) {
          await sendGroupNote(`⚠️ WhatsApp rechazó el envío de la imagen a <b>${clientLabel}</b>. Revisá los logs de Vercel.`);
          return res.status(200).json({ ok: true });
        }

        const now = Date.now();
        session.lastBotMessageAt = now;
        appendTurn(session, "model", `[Imagen enviada]${caption ? " " + caption : ""}`);
        await saveSession(session);

        // Si venimos de un comprobante inválido (py_no), programamos el recordatorio de 5 min si no responde
        if (session.paymentIssue && !session.followupSent) {
          await scheduleFollowup(phone, now);
        }

        await linkTelegramMessageToPhone(msg.message_id, phone);
        const confirmId = await sendGroupNote(`🖼️ Imagen enviada a <b>${clientLabel}</b> en WhatsApp.`);
        if (confirmId) await linkTelegramMessageToPhone(confirmId, phone);
        return res.status(200).json({ ok: true });
      }

      // --- B) Reply con DOCUMENTO (PDF o imagen enviada como archivo sin compresión) ---
      if (msg.document?.file_id) {
        const doc = msg.document;
        const mimeType = doc.mime_type || "application/pdf";
        const filename = doc.file_name || (mimeType.includes("pdf") ? "documento.pdf" : "archivo");

        const file = await downloadTelegramFile(doc.file_id, mimeType, filename);
        if (!file) {
          await sendGroupNote(`⚠️ No pude descargar el archivo <b>${escapeHtml(filename)}</b> desde Telegram (máximo 20 MB).`);
          return res.status(200).json({ ok: true });
        }

        const sent = await sendDocumentMessage(phone, file.buffer, file.mimeType, file.filename, caption);
        if (!sent) {
          await sendGroupNote(`⚠️ WhatsApp rechazó el archivo <b>${escapeHtml(file.filename)}</b> para <b>${clientLabel}</b>. Verificá que sea PDF o un formato soportado.`);
          return res.status(200).json({ ok: true });
        }

        const now = Date.now();
        session.lastBotMessageAt = now;
        appendTurn(session, "model", `[Archivo enviado: ${file.filename}]${caption ? " " + caption : ""}`);
        await saveSession(session);

        if (session.paymentIssue && !session.followupSent) {
          await scheduleFollowup(phone, now);
        }

        await linkTelegramMessageToPhone(msg.message_id, phone);
        const confirmId = await sendGroupNote(`📄 Archivo <b>${escapeHtml(file.filename)}</b> enviado a <b>${clientLabel}</b> en WhatsApp.`);
        if (confirmId) await linkTelegramMessageToPhone(confirmId, phone);
        return res.status(200).json({ ok: true });
      }

      // --- C) Reply con TEXTO normal ---
      if (!replyText) return res.status(200).json({ ok: true });

      const sent = await sendTextMessage(phone, replyText);
      if (!sent) {
        await sendGroupNote(`⚠️ No se pudo enviar el mensaje de texto a <b>${clientLabel}</b> en WhatsApp.`);
        return res.status(200).json({ ok: true });
      }

      const now = Date.now();
      session.lastBotMessageAt = now;
      appendTurn(session, "model", replyText);
      await saveSession(session);

      // Si venimos de marcar un detalle con el pago (comprobante falso / no llegó),
      // programamos el recordatorio a los 5 minutos por si el cliente no contesta
      if (session.paymentIssue && !session.followupSent) {
        await scheduleFollowup(phone, now);
      }

      await linkTelegramMessageToPhone(msg.message_id, phone);
      const confirmId = await sendGroupNote(`📤 Enviado a <b>${clientLabel}</b> en WhatsApp.`);
      if (confirmId) await linkTelegramMessageToPhone(confirmId, phone);

      return res.status(200).json({ ok: true });
    }

    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error("Error en webhook de Telegram:", err);
    return res.status(200).json({ ok: false });
  }
}
