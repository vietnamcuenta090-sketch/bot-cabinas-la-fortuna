import type { VercelRequest, VercelResponse } from "@vercel/node";
import { generateBotResponse } from "../src/gemini";
import {
  downloadWhatsAppMedia,
  sendCatalogMessage,
  sendTextMessage,
  sendVoiceNoteReply,
  sendWebsiteButton,
} from "../src/whatsapp";

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method === "GET") {
    const mode = req.query["hub.mode"];
    const token = req.query["hub.verify_token"];
    const challenge = req.query["hub.challenge"];

    if (mode === "subscribe" && token === process.env.VERIFY_TOKEN) {
      return res.status(200).send(challenge);
    }
    return res.status(403).send("Token de verificación inválido");
  }

  if (req.method === "POST") {
    try {
      const entry = req.body?.entry?.[0];
      const value = entry?.changes?.[0]?.value;
      const message = value?.messages?.[0];

      if (!message) {
        return res.status(200).json({ status: "ignored" });
      }

      const from: string = message.from;
      let decision;

      if (message.type === "text") {
        decision = await generateBotResponse({ text: message.text.body });
        await sendTextMessage(from, decision.reply);
      } else if (message.type === "audio") {
        const { buffer, mimeType } = await downloadWhatsAppMedia(message.audio.id);
        decision = await generateBotResponse({
          audioBuffer: buffer,
          audioMimeType: mimeType,
        });

        const sentAudio = await sendVoiceNoteReply(from, decision.reply);
        if (!sentAudio) {
          await sendTextMessage(from, decision.reply);
        }
      } else {
        await sendTextMessage(
          from,
          "¡Hola! Recibí tu mensaje. Escribime o mandame una nota de voz con las fechas y cantidad de personas, y con gusto te comparto nuestras cabinas disponibles en La Fortuna."
        );
        return res.status(200).json({ status: "handled_other" });
      }

      if (decision.sendCatalog) {
        await sendCatalogMessage(from);
      }

      if (decision.sendWebButton) {
        await sendWebsiteButton(from);
      }

      return res.status(200).json({ status: "ok" });
    } catch (error) {
      console.error("Error procesando webhook:", error);
      return res.status(200).json({ status: "error_logged" });
    }
  }

  return res.status(405).send("Método no permitido");
}
