// Webhook de Telegram para controlar disponibilidad, SINPE, confirmaciones, reembolsos y envío al cliente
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
  return (process.env.BOT_INTERNAL_SECRET || "").replace(/[^A-Za-z0-9_-]/g, "");
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method !== "POST") {
    return res.status(200).json({ ok: true, service: "telegram-webhook" });
  }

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

      // --- B) NO DISPONIBLE ---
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
        session.followupSent = false;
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

      // --- C) PAGO VERIFICADO: Confirmar reserva final y guardar respaldo en lastConfirmedBooking ---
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
        session.followupSent = true;
        session.confirmedAt = now;
        if (session.booking) {
          session.lastConfirmedBooking = { ...session.booking };
        }
        session.refundRequest = null;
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

      // --- D) DETALLE CON EL PAGO ---
      if (action === "py_no") {
        session.status = "awaiting_payment";
        session.paymentIssue = true;
        session.followupSent = false;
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

      // --- E) REEMBOLSO/REPROGRAMACIÓN: Aprobar cambio de fecha ---
      if (action === "rf_ok") {
        const rf = session.refundRequest;
        const saved = session.lastConfirmedBooking || session.booking;
        const finalCabin = rf?.newCabin || rf?.originalCabin || saved?.cabin || (isEn ? "Your stay" : "Tu hospedaje");
        const finalCheckIn = rf?.newCheckIn || rf?.newCheckInIso || (isEn ? "As agreed" : "Según lo acordado");
        const finalCheckOut = rf?.newCheckOut || rf?.newCheckOutIso || null;
        const datesLine = finalCheckOut ? `${finalCheckIn} → ${finalCheckOut}` : finalCheckIn;

        const waMsg = isEn
          ? [
              `✅ *Date Change Confirmed!* Hi${session.clientName ? ` ${session.clientName}` : ""}, management approved moving your reservation:`,
              "",
              `• *Stay:* ${finalCabin}`,
              `• *New dates:* ${datesLine}`,
              "• *Check-in:* 2:00 PM | *Check-out:* 11:00 AM",
              "",
              "We look forward to welcoming you to Villas Boutique La Fortuna!",
            ].join("\n")
          : [
              `✅ *¡Cambio de fecha confirmado!* Hola${session.clientName ? ` ${session.clientName}` : ""}, administración aprobó la reprogramación de tu estadía:`,
              "",
              `• *Hospedaje:* ${finalCabin}`,
              `• *Nuevas fechas:* ${datesLine}`,
              "• *Check-in:* 2:00 p. m. | *Check-out:* 11:00 a. m.",
              "",
              "¡Te esperamos en Villas Boutique La Fortuna! Si necesitás algo más, aquí seguimos.",
            ].join("\n");

        await sendTextMessage(phone, waMsg);
        const now = Date.now();
        const updatedBooking = {
          cabin: finalCabin,
          checkIn: finalCheckIn,
          checkOut: finalCheckOut,
          nights: rf?.newNights ?? rf?.originalNights ?? saved?.nights ?? null,
          guests: saved?.guests ?? null,
          estimatedTotalCRC: saved?.estimatedTotalCRC ?? null,
          notes: saved?.notes ?? null,
        };
        session.booking = updatedBooking;
        session.lastConfirmedBooking = { ...updatedBooking };
        session.refundRequest = null;
        session.status = "confirmed";
        session.confirmedAt = now;
        session.followupSent = true;
        session.lastBotMessageAt = now;
        appendTurn(session, "model", waMsg);
        await saveSession(session);

        await answerCallbackQuery(cq.id, "¡Cambio de fecha confirmado en WhatsApp!");
        await editTelegramMessageStatus(
          chatId,
          msgId,
          originalText,
          `✅ Cambio de fecha aprobado por ${actor} — Recordá liberar las fechas viejas y bloquear las nuevas en Airbnb.`,
          isCaption
        );
        return res.status(200).json({ ok: true });
      }

      // --- F) REEMBOLSO/REPROGRAMACIÓN: Mantener sin reembolso y pedir otra fecha ---
      if (action === "rf_alt") {
        const waMsg = isEn
          ? `Hi${session.clientName ? ` ${session.clientName}` : ""}, we reviewed your case with management. Unfortunately a refund isn't possible, but we're happy to move your stay to another date. What other dates would work for you so I can check availability?`
          : `Hola${session.clientName ? ` ${session.clientName}` : ""}, ya validamos tu caso con administración: lamentablemente el reembolso no es posible, pero con mucho gusto te mantenemos la reserva para moverla a otra fecha. ¿Qué otros días te servirían para revisarte disponibilidad?`;

        await sendTextMessage(phone, waMsg);
        const now = Date.now();
        session.status = "browsing";
        session.followupSent = true;
        if (session.refundRequest) {
          session.refundRequest.newCheckIn = null;
          session.refundRequest.newCheckOut = null;
          session.refundRequest.newCheckInIso = null;
          session.refundRequest.newCheckOutIso = null;
          session.refundRequest.calendarStatus = null;
        }
        session.lastBotMessageAt = now;
        appendTurn(session, "model", waMsg);
        await saveSession(session);

        await answerCallbackQuery(cq.id, "Enviado al cliente — bot listo para revisar nuevas fechas");
        await editTelegramMessageStatus(
          chatId,
          msgId,
          originalText,
          `📅 Atendido por ${actor} — Se mantuvo política sin reembolso y se pidieron nuevas fechas (bot activo para revisar calendario).`,
          isCaption
        );
        return res.status(200).json({ ok: true });
      }

      // --- G) REEMBOLSO/REPROGRAMACIÓN: Tomar control manual por Reply ---
      if (action === "rf_man") {
        session.status = "pending_refund_review";
        session.followupSent = true;
        await saveSession(session);

        await answerCallbackQuery(cq.id, "Dale Responder (Reply) para contestarle directo al cliente");
        const noteId = await sendGroupNote(
          `💬 ${escapeHtml(actor)} tomó el caso de reembolso de <b>${escapeHtml(session.clientName || phone)}</b>.\n` +
            `Dale <b>Responder (Reply)</b> a este mensaje o a la alerta para escribirle por WhatsApp (o escribí <code>/liberar</code> para devolverlo al bot).`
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

      if (replyText.toLowerCase() === "/liberar") {
        session.status = "browsing";
        session.paymentIssue = false;
        session.refundRequest = null;
        await saveSession(session);
        const noteId = await sendGroupNote(`🤖 Chat de <b>${clientLabel}</b> devuelto al bot automático.`);
        if (noteId) await linkTelegramMessageToPhone(noteId, phone);
        return res.status(200).json({ ok: true });
      }

      // --- A) Reply con FOTO ---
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

        if (session.paymentIssue && !session.followupSent) {
          await scheduleFollowup(phone, now);
        }

        await linkTelegramMessageToPhone(msg.message_id, phone);
        const confirmId = await sendGroupNote(`🖼️ Imagen enviada a <b>${clientLabel}</b> en WhatsApp.`);
        if (confirmId) await linkTelegramMessageToPhone(confirmId, phone);
        return res.status(200).json({ ok: true });
      }

      // --- B) Reply con DOCUMENTO ---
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

      // --- C) Reply con TEXTO ---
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
