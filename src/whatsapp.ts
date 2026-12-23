// Cliente ligero de WhatsApp Cloud API (Meta): texto, botón web, imágenes, PDFs y audio
import type { LanguageCode } from "./types";

const GRAPH_VERSION = "v25.0";

function getWhatsAppConfig() {
  return {
    token: (process.env.WHATSAPP_TOKEN || "").trim(),
    phoneNumberId: (process.env.PHONE_NUMBER_ID || "").trim(),
    websiteUrl: (process.env.WEBSITE_URL || "https://villas-boutique-la-fortuna.vercel.app").trim(),
  };
}

/**
 * Envía cualquier carga útil a la API de mensajes de WhatsApp Cloud.
 * Devuelve true si Meta aceptó el envío, o false si hubo error.
 */
async function sendWhatsAppPayload(payload: Record<string, unknown>): Promise<boolean> {
  const { token, phoneNumberId } = getWhatsAppConfig();
  if (!token || !phoneNumberId) {
    console.error("Faltan WHATSAPP_TOKEN o PHONE_NUMBER_ID en variables de entorno.");
    return false;
  }

  const url = `https://graph.facebook.com/${GRAPH_VERSION}/${phoneNumberId}/messages`;

  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      ...payload,
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    console.error("Error enviando mensaje a WhatsApp:", res.status, errText);
    return false;
  }

  return true;
}

/**
 * Sube un archivo binario (imagen, PDF, documento o audio) a Meta y devuelve su media_id.
 */
export async function uploadWhatsAppMedia(
  buffer: Buffer,
  mimeType: string,
  filename: string
): Promise<string | null> {
  const { token, phoneNumberId } = getWhatsAppConfig();
  if (!token || !phoneNumberId) {
    console.error("Faltan WHATSAPP_TOKEN o PHONE_NUMBER_ID para subir archivo a Meta.");
    return null;
  }

  const formData = new FormData();
  formData.append("messaging_product", "whatsapp");
  formData.append(
    "file",
    new Blob([new Uint8Array(buffer)], { type: mimeType }),
    filename
  );

  try {
    const uploadRes = await fetch(
      `https://graph.facebook.com/${GRAPH_VERSION}/${phoneNumberId}/media`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      }
    );

    if (!uploadRes.ok) {
      console.error("Error subiendo archivo a Meta:", uploadRes.status, await uploadRes.text());
      return null;
    }

    const { id } = (await uploadRes.json()) as { id?: string };
    return id || null;
  } catch (err) {
    console.error("Excepción subiendo archivo a Meta:", err);
    return null;
  }
}

export async function sendTextMessage(to: string, body: string): Promise<boolean> {
  return await sendWhatsAppPayload({
    to,
    type: "text",
    text: { preview_url: false, body },
  });
}

/**
 * Envía una imagen al cliente en WhatsApp (con texto/pie de foto opcional).
 */
export async function sendImageMessage(
  to: string,
  buffer: Buffer,
  mimeType: string,
  caption?: string,
  filename = "imagen.jpg"
): Promise<boolean> {
  const mediaId = await uploadWhatsAppMedia(buffer, mimeType, filename);
  if (!mediaId) return false;

  const imageObj: Record<string, string> = { id: mediaId };
  if (caption && caption.trim()) {
    imageObj.caption = caption.trim().slice(0, 1024);
  }

  return await sendWhatsAppPayload({
    to,
    type: "image",
    image: imageObj,
  });
}

/**
 * Envía un documento (por ejemplo PDF) al cliente en WhatsApp con su nombre de archivo y pie opcional.
 */
export async function sendDocumentMessage(
  to: string,
  buffer: Buffer,
  mimeType: string,
  filename: string,
  caption?: string
): Promise<boolean> {
  const mediaId = await uploadWhatsAppMedia(buffer, mimeType, filename);
  if (!mediaId) return false;

  const docObj: Record<string, string> = {
    id: mediaId,
    filename: filename || "documento.pdf",
  };
  if (caption && caption.trim()) {
    docObj.caption = caption.trim().slice(0, 1024);
  }

  return await sendWhatsAppPayload({
    to,
    type: "document",
    document: docObj,
  });
}

export async function sendWebsiteButton(to: string, lang: LanguageCode = "es"): Promise<boolean> {
  const { websiteUrl } = getWhatsAppConfig();
  if (!websiteUrl || websiteUrl.includes("tu-sitio-web.com")) {
    return false;
  }

  const bodyText =
    lang === "en"
      ? "You can explore photos, details, and rates for all 25 stays on our website:"
      : "Aquí podés ver fotos, detalles y tarifas de nuestras 25 opciones:";

  const buttonText = lang === "en" ? "Visit website" : "Ver página web";

  return await sendWhatsAppPayload({
    to,
    type: "interactive",
    interactive: {
      type: "cta_url",
      body: { text: bodyText },
      action: {
        name: "cta_url",
        parameters: {
          display_text: buttonText,
          url: websiteUrl,
        },
      },
    },
  });
}

export async function downloadWhatsAppMedia(mediaId: string): Promise<{
  buffer: Buffer;
  mimeType: string;
}> {
  const { token } = getWhatsAppConfig();

  const metaRes = await fetch(
    `https://graph.facebook.com/${GRAPH_VERSION}/${mediaId}`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  const metaData = (await metaRes.json()) as { url: string; mime_type: string };

  const fileRes = await fetch(metaData.url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const arrayBuffer = await fileRes.arrayBuffer();

  return {
    buffer: Buffer.from(arrayBuffer),
    mimeType: (metaData.mime_type || "application/octet-stream").split(";")[0],
  };
}

export async function sendVoiceNoteReply(to: string, text: string): Promise<boolean> {
  const ttsKey = (process.env.GOOGLE_TTS_API_KEY || "").trim();
  if (!ttsKey) return false;

  const cleanText = text.replace(/[*_~`#]/g, "");

  const ttsRes = await fetch(
    `https://texttospeech.googleapis.com/v1/text:synthesize?key=${ttsKey}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        input: { text: cleanText },
        voice: {
          languageCode: "es-US",
          name: "es-US-Neural2-A",
        },
        audioConfig: {
          audioEncoding: "OGG_OPUS",
        },
      }),
    }
  );

  if (!ttsRes.ok) {
    console.error("Error en Google TTS:", await ttsRes.text());
    return false;
  }

  const { audioContent } = (await ttsRes.json()) as { audioContent: string };
  const audioBuffer = Buffer.from(audioContent, "base64");

  const mediaId = await uploadWhatsAppMedia(audioBuffer, "audio/ogg", "respuesta.ogg");
  if (!mediaId) return false;

  return await sendWhatsAppPayload({
    to,
    type: "audio",
    audio: { id: mediaId },
  });
}
