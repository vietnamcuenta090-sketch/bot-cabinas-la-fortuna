// Endpoint llamado por Upstash QStash 5 minutos después de una respuesta del bot
import { appendTurn, getSession, saveSession } from "../src/memory";
import type { ApiRequest, ApiResponse } from "../src/types";
import { sendTextMessage } from "../src/whatsapp";

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "Method Not Allowed" });
  }

  const body = (typeof req.body === "string" ? JSON.parse(req.body) : (req.body || {})) as {
    phone?: string;
    expectedBotMessageAt?: number;
    secret?: string;
  };

  // Validar secreto interno para evitar disparos externos no autorizados
  const expectedSecret = (process.env.BOT_INTERNAL_SECRET || "").trim();
  const headerSecret = String(req.headers["x-bot-secret"] || "");
  if (expectedSecret && headerSecret !== expectedSecret && body.secret !== expectedSecret) {
    return res.status(403).json({ ok: false, error: "Unauthorized" });
  }

  const phone = (body.phone || "").trim();
  const expectedBotMessageAt = Number(body.expectedBotMessageAt || 0);
  if (!phone) {
    return res.status(400).json({ ok: false, error: "Missing phone" });
  }

  try {
    const session = await getSession(phone);

    // 1. Si ya se envió el seguimiento una vez en este chat, nunca se repite
    if (session.followupSent) {
      return res.status(200).json({ ok: true, skipped: "already_sent" });
    }

    // 2. Si el chat ya pasó a solicitud de disponibilidad, pago o reserva confirmada, no enviamos seguimiento
    if (session.status !== "browsing") {
      return res.status(200).json({ ok: true, skipped: `status_${session.status}` });
    }

    // 3. Si hubo una interacción más reciente después de programar este aviso, dejamos que corra el aviso nuevo
    if (expectedBotMessageAt && session.lastBotMessageAt > expectedBotMessageAt) {
      return res.status(200).json({ ok: true, skipped: "superseded_by_newer_turn" });
    }

    // 4. Si el cliente ya respondió después del último mensaje del bot, no hace falta escribirle
    if (session.lastUserMessageAt > session.lastBotMessageAt) {
      return res.status(200).json({ ok: true, skipped: "user_already_replied" });
    }

    const namePart = session.clientName ? ` ${session.clientName}` : "";
    const followupMsg =
      session.language === "en"
        ? `Hi${namePart}, are you still interested in checking options or dates at Villas Boutique La Fortuna? I'm here whenever you're ready.`
        : `Hola${namePart}, ¿seguís interesado en ver opciones o fechas en Villas Boutique La Fortuna? Con mucho gusto te ayudo cuando gustés.`;

    await sendTextMessage(phone, followupMsg);

    session.followupSent = true;
    session.lastBotMessageAt = Date.now();
    appendTurn(session, "model", followupMsg);
    await saveSession(session);

    return res.status(200).json({ ok: true, sent: true });
  } catch (err) {
    console.error("Error ejecutando seguimiento de 5 minutos:", err);
    return res.status(500).json({ ok: false });
  }
}
