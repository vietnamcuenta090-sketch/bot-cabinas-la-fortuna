// Integración con el grupo privado de Telegram ("Alertas villas boutique")
import type { RescheduleCheckResult } from "./calendar";
import type { BookingDraft, ChatSession, PaymentReceiver } from "./types";

export const SINPE_ACCOUNTS: Record<PaymentReceiver, { phoneDisplay: string; holder: string; shortLabel: string }> = {
  kendall: {
    phoneDisplay: "8694-9172",
    holder: "Kendall Campos",
    shortLabel: "Kendall",
  },
  erick: {
    phoneDisplay: "8891-0778",
    holder: "Erick Jiménez",
    shortLabel: "Erick",
  },
};

function getTelegramConfig() {
  return {
    token: (process.env.TELEGRAM_BOT_TOKEN || "").trim(),
    chatId: (process.env.TELEGRAM_CHAT_ID || "").trim(),
  };
}

/**
 * Escapa caracteres especiales de HTML para mensajes seguros en Telegram.
 */
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Formatea montos en colones costarricenses (ej. ₡45.000).
 */
export function formatCRC(amount: number | null | undefined): string {
  if (!amount || !Number.isFinite(amount) || amount <= 0) return "Por confirmar";
  return "₡" + Math.round(amount).toLocaleString("es-CR").replace(/,/g, ".");
}

/**
 * Calcula el adelanto requerido según la política del negocio:
 * - 1 noche: 100 % del pago.
 * - 2 o más noches: 50 % de adelanto.
 */
export function calculatePaymentTerms(booking: BookingDraft | null): {
  percent: number | null;
  amountCRC: number | null;
  labelEs: string;
  labelEn: string;
} {
  const nights = booking?.nights ?? null;
  const total = booking?.estimatedTotalCRC ?? null;

  if (nights === 1) {
    return {
      percent: 100,
      amountCRC: total,
      labelEs: total ? `100% por ser 1 noche (${formatCRC(total)})` : "100% por ser 1 noche",
      labelEn: total ? `100% for a 1-night stay (${formatCRC(total)})` : "100% for a 1-night stay",
    };
  }

  if (nights && nights >= 2) {
    const half = total ? Math.round(total / 2) : null;
    return {
      percent: 50,
      amountCRC: half,
      labelEs: half ? `50% de adelanto (${formatCRC(half)} de ${formatCRC(total)})` : "50% de adelanto",
      labelEn: half ? `50% deposit (${formatCRC(half)} of ${formatCRC(total)})` : "50% deposit",
    };
  }

  return {
    percent: null,
    amountCRC: null,
    labelEs: "100% si es 1 noche, o 50% si son 2 o más noches",
    labelEn: "100% for 1 night, or 50% for 2+ nights",
  };
}

/**
 * Llama a un método JSON de la API de Telegram Bot.
 */
export async function telegramApi<T = unknown>(
  method: string,
  body: Record<string, unknown>
): Promise<T | null> {
  const { token } = getTelegramConfig();
  if (!token) {
    console.error("Falta TELEGRAM_BOT_TOKEN en variables de entorno.");
    return null;
  }

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

    const data = (await res.json()) as { ok: boolean; result?: T; description?: string };
    if (!data.ok) {
      console.error(`Error Telegram API (${method}):`, data.description);
      return null;
    }
    return (data.result ?? null) as T | null;
  } catch (err) {
    console.error(`Excepción Telegram API (${method}):`, err);
    return null;
  }
}

/**
 * Envía una ficha de solicitud de disponibilidad al grupo con botones interactivos.
 */
export async function sendAvailabilityAlert(session: ChatSession): Promise<number | null> {
  const { chatId } = getTelegramConfig();
  if (!chatId) {
    console.error("Falta TELEGRAM_CHAT_ID en variables de entorno.");
    return null;
  }

  const b = session.booking;
  const payment = calculatePaymentTerms(b);
  const name = escapeHtml(session.clientName || "Cliente sin nombre");
  const cabin = escapeHtml(b?.cabin || "Por definir");
  const dates = b?.checkIn
    ? `${escapeHtml(b.checkIn)}${b.checkOut ? ` → ${escapeHtml(b.checkOut)}` : ""}${b.nights ? ` (${b.nights} ${b.nights === 1 ? "noche" : "noches"})` : ""}`
    : "Por definir";
  const guests = escapeHtml(b?.guests || "Por definir");
  const totalTxt = b?.estimatedTotalCRC ? formatCRC(b.estimatedTotalCRC) : "Por confirmar";
  const notesLine = b?.notes ? `\n📝 <b>Notas:</b> ${escapeHtml(b.notes)}` : "";

  const text = [
    "🔔 <b>NUEVA SOLICITUD DE DISPONIBILIDAD</b>",
    "",
    `👤 <b>Cliente:</b> ${name}`,
    `📱 <b>WhatsApp:</b> <a href="https://wa.me/${session.phone}">+${session.phone}</a>`,
    `🏡 <b>Cabina:</b> ${cabin}`,
    `📅 <b>Fechas:</b> ${dates}`,
    `👥 <b>Personas:</b> ${guests}`,
    `💰 <b>Total estimado:</b> ${totalTxt}`,
    `💳 <b>Monto a pedir:</b> ${escapeHtml(payment.labelEs)}${notesLine}`,
    "",
    "👇 <i>Tocá un botón para responderle directo en WhatsApp, o dale Responder (Reply) a este mensaje para escribirle algo personalizado:</i>",
  ].join("\n");

  const result = await telegramApi<{ message_id: number }>("sendMessage", {
    chat_id: chatId,
    text,
    parse_mode: "HTML",
    disable_web_page_preview: true,
    reply_markup: {
      inline_keyboard: [
        [{ text: "✅ Disponible (SINPE Kendall)", callback_data: `av_k:${session.phone}` }],
        [{ text: "✅ Disponible (SINPE Erick)", callback_data: `av_e:${session.phone}` }],
        [{ text: "❌ No disponible", callback_data: `noav:${session.phone}` }],
      ],
    },
  });

  return result?.message_id ?? null;
}

/**
 * Envía al grupo de Telegram la notificación de solicitud de REEMBOLSO / REPROGRAMACIÓN
 * con villa y fechas originales, motivo del cliente y resultado del chequeo automático de calendario iCal.
 */
export async function sendRefundAlert(
  session: ChatSession,
  checkResult: RescheduleCheckResult | null
): Promise<number | null> {
  const { chatId } = getTelegramConfig();
  if (!chatId) {
    console.error("Falta TELEGRAM_CHAT_ID en variables de entorno.");
    return null;
  }

  const rf = session.refundRequest;
  const saved = session.lastConfirmedBooking || session.booking;

  const name = escapeHtml(session.clientName || "Cliente sin nombre");
  const origCabin = escapeHtml(rf?.originalCabin || saved?.cabin || "Por confirmar");
  const origCheckIn = rf?.originalCheckIn || saved?.checkIn;
  const origCheckOut = rf?.originalCheckOut || saved?.checkOut;
  const origDates = origCheckIn
    ? `${escapeHtml(origCheckIn)}${origCheckOut ? ` → ${escapeHtml(origCheckOut)}` : ""}`
    : "Por confirmar";
  const reason = escapeHtml(rf?.reason || "No especificado");

  const lines: string[] = [
    "🚨 <b>SOLICITUD DE REEMBOLSO / CAMBIO DE FECHA</b>",
    "",
    `👤 <b>Cliente:</b> ${name}`,
    `📱 <b>WhatsApp:</b> <a href="https://wa.me/${session.phone}">+${session.phone}</a>`,
    `🏡 <b>Villa asignada:</b> ${origCabin}`,
    `📅 <b>Fechas originales:</b> ${origDates}`,
    `📝 <b>Motivo indicado:</b> ${reason}`,
  ];

  const hasNewDate = Boolean(rf?.newCheckIn || rf?.newCheckInIso);
  if (hasNewDate) {
    const newCabinTxt = escapeHtml(rf?.newCabin || checkResult?.cabinName || rf?.originalCabin || saved?.cabin || "Misma villa");
    const newDatesTxt = rf?.newCheckIn
      ? `${escapeHtml(rf.newCheckIn)}${rf.newCheckOut ? ` → ${escapeHtml(rf.newCheckOut)}` : ""}`
      : `${escapeHtml(rf?.newCheckInIso || "")}${rf?.newCheckOutIso ? ` → ${escapeHtml(rf.newCheckOutIso)}` : ""}`;

    lines.push("");
    lines.push(`🔄 <b>Nueva fecha solicitada:</b> ${newDatesTxt} (${newCabinTxt})`);

    if (checkResult) {
      if (checkResult.status === "available") {
        lines.push("✅ <b>Calendario Airbnb (iCal):</b> DISPONIBLE");
      } else if (checkResult.status === "unavailable") {
        lines.push("❌ <b>Calendario Airbnb (iCal):</b> OCUPADA para esas fechas");
        if (checkResult.nearbyDates.length > 0) {
          lines.push(
            `📆 <b>Fechas cercanas ofrecidas:</b> ${escapeHtml(checkResult.nearbyDates.map((d) => d.label).join(" · "))}`
          );
        }
        if (checkResult.similarCabins.length > 0) {
          lines.push(
            `🏡 <b>Villas similares ofrecidas:</b> ${escapeHtml(checkResult.similarCabins.map((c) => c.name).join(" · "))}`
          );
        }
        lines.push("🤖 <i>El bot quedó activo por si el cliente elige alguna de estas alternativas.</i>");
      } else if (checkResult.status === "no_calendar") {
        lines.push("ℹ️ <b>Calendario iCal:</b> Esta villa aún no tiene enlace conectado (verificar manualmente en Airbnb).");
      } else {
        lines.push("⚠️ <b>Calendario iCal:</b> No se pudo consultar en este momento (verificar manualmente).");
      }
    }
  } else {
    lines.push("");
    lines.push("🔄 <b>Nueva fecha solicitada:</b> Aún no indicó nueva fecha");
  }

  lines.push("");
  lines.push("👇 <i>Validá con los botones de abajo o dale Responder (Reply) a este mensaje para escribirle directo en WhatsApp:</i>");

  const buttons: Array<Array<{ text: string; callback_data: string }>> = [];
  if (hasNewDate && checkResult?.status !== "unavailable") {
    buttons.push([{ text: "✅ Aprobar cambio de fecha", callback_data: `rf_ok:${session.phone}` }]);
  }
  buttons.push([{ text: "📅 Mantener sin reembolso y pedir otra fecha", callback_data: `rf_alt:${session.phone}` }]);
  buttons.push([{ text: "💬 Responder manual (Reply)", callback_data: `rf_man:${session.phone}` }]);

  const result = await telegramApi<{ message_id: number }>("sendMessage", {
    chat_id: chatId,
    text: lines.join("\n"),
    parse_mode: "HTML",
    disable_web_page_preview: true,
    reply_markup: { inline_keyboard: buttons },
  });

  return result?.message_id ?? null;
}

/**
 * Reenvía al grupo de Telegram la foto o PDF del comprobante de pago recibido por WhatsApp.
 */
export async function sendPaymentReceiptAlert(
  session: ChatSession,
  buffer: Buffer,
  mimeType: string,
  captionNote?: string
): Promise<number | null> {
  const { token, chatId } = getTelegramConfig();
  if (!token || !chatId) return null;

  const isImage = mimeType.startsWith("image/");
  const endpoint = isImage ? "sendPhoto" : "sendDocument";
  const fieldName = isImage ? "photo" : "document";
  const ext = mimeType.includes("pdf") ? "pdf" : mimeType.includes("png") ? "png" : "jpg";

  const b = session.booking;
  const payment = calculatePaymentTerms(b);
  const receiverInfo = session.paymentReceiver ? SINPE_ACCOUNTS[session.paymentReceiver] : null;

  const caption = [
    "🧾 <b>COMPROBANTE DE PAGO RECIBIDO</b>",
    `👤 <b>Cliente:</b> ${escapeHtml(session.clientName || "Cliente")} (+${session.phone})`,
    `🏡 <b>Cabina:</b> ${escapeHtml(b?.cabin || "Por confirmar")}`,
    `📅 <b>Fechas:</b> ${escapeHtml(b?.checkIn || "?")}${b?.checkOut ? ` → ${escapeHtml(b.checkOut)}` : ""}`,
    receiverInfo ? `📲 <b>SINPE enviado:</b> ${receiverInfo.phoneDisplay} (${receiverInfo.holder})` : "",
    `💰 <b>Esperado:</b> ${escapeHtml(payment.labelEs)}`,
    captionNote ? `💬 <b>Mensaje cliente:</b> ${escapeHtml(captionNote)}` : "",
    "",
    "Revisá el banco, bloqueá en Airbnb y confirmá abajo 👇",
  ]
    .filter(Boolean)
    .join("\n");

  const replyMarkup = {
    inline_keyboard: [
      [{ text: "🎉 Pago verificado (Confirmar reserva)", callback_data: `py_ok:${session.phone}` }],
      [{ text: "⚠️ Hay un detalle con el pago", callback_data: `py_no:${session.phone}` }],
    ],
  };

  const formData = new FormData();
  formData.append("chat_id", chatId);
  formData.append("caption", caption);
  formData.append("parse_mode", "HTML");
  formData.append("reply_markup", JSON.stringify(replyMarkup));
  formData.append(fieldName, new Blob([new Uint8Array(buffer)], { type: mimeType }), `comprobante.${ext}`);

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/${endpoint}`, {
      method: "POST",
      body: formData,
    });
    const data = (await res.json()) as { ok: boolean; result?: { message_id: number }; description?: string };
    if (!data.ok) {
      console.error("Error enviando comprobante a Telegram:", data.description);
      return null;
    }
    return data.result?.message_id ?? null;
  } catch (err) {
    console.error("Excepción enviando comprobante a Telegram:", err);
    return null;
  }
}

/**
 * Envía un aviso informativo simple al grupo de Telegram.
 */
export async function sendGroupNote(textHtml: string): Promise<number | null> {
  const { chatId } = getTelegramConfig();
  if (!chatId) return null;

  const result = await telegramApi<{ message_id: number }>("sendMessage", {
    chat_id: chatId,
    text: textHtml,
    parse_mode: "HTML",
    disable_web_page_preview: true,
  });
  return result?.message_id ?? null;
}

export async function answerCallbackQuery(callbackQueryId: string, text: string): Promise<void> {
  await telegramApi("answerCallbackQuery", {
    callback_query_id: callbackQueryId,
    text,
    show_alert: false,
  });
}

export async function editTelegramMessageStatus(
  chatId: string | number,
  messageId: number,
  originalText: string,
  statusFooter: string,
  isCaption = false
): Promise<void> {
  const updated = `${originalText}\n\n━━━━━━━━━━━━━━\n${statusFooter}`;
  if (isCaption) {
    await telegramApi("editMessageCaption", {
      chat_id: chatId,
      message_id: messageId,
      caption: updated.slice(0, 1020),
      reply_markup: { inline_keyboard: [] },
    });
  } else {
    await telegramApi("editMessageText", {
      chat_id: chatId,
      message_id: messageId,
      text: updated,
      disable_web_page_preview: true,
      reply_markup: { inline_keyboard: [] },
    });
  }
}

/**
 * Descarga un archivo (foto o documento/PDF) enviado en Telegram usando su file_id.
 */
export async function downloadTelegramFile(
  fileId: string,
  fallbackMime = "application/octet-stream",
  fallbackName = "archivo"
): Promise<{ buffer: Buffer; mimeType: string; filename: string } | null> {
  const { token } = getTelegramConfig();
  if (!token) {
    console.error("Falta TELEGRAM_BOT_TOKEN para descargar archivo de Telegram.");
    return null;
  }

  const fileInfo = await telegramApi<{ file_path?: string }>("getFile", {
    file_id: fileId,
  });

  if (!fileInfo?.file_path) {
    console.error("Telegram no devolvió file_path para:", fileId);
    return null;
  }

  try {
    const fileUrl = `https://api.telegram.org/file/bot${token}/${fileInfo.file_path}`;
    const res = await fetch(fileUrl);
    if (!res.ok) {
      console.error("Error descargando archivo de Telegram:", res.status);
      return null;
    }

    const arrayBuffer = await res.arrayBuffer();
    const pathName = fileInfo.file_path.split("/").pop() || fallbackName;
    const ext = pathName.split(".").pop()?.toLowerCase() || "";

    let mimeType = fallbackMime;
    if (!mimeType || mimeType === "application/octet-stream") {
      if (ext === "pdf") mimeType = "application/pdf";
      else if (ext === "png") mimeType = "image/png";
      else if (ext === "webp") mimeType = "image/webp";
      else if (ext === "jpg" || ext === "jpeg") mimeType = "image/jpeg";
    }

    return {
      buffer: Buffer.from(arrayBuffer),
      mimeType,
      filename: fallbackName !== "archivo" ? fallbackName : pathName,
    };
  } catch (err) {
    console.error("Excepción descargando archivo de Telegram:", err);
    return null;
  }
}
