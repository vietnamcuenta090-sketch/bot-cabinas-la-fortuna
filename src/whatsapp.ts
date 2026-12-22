const GRAPH_VERSION = "v25.0";

function getWhatsAppConfig() {
  return {
    token: process.env.WHATSAPP_TOKEN!,
    phoneNumberId: process.env.PHONE_NUMBER_ID!,
    websiteUrl: process.env.WEBSITE_URL || "https://villas-boutique-la-fortuna.vercel.app",
  };
}

async function sendWhatsAppPayload(payload: Record<string, unknown>) {
  const { token, phoneNumberId } = getWhatsAppConfig();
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
  }
}

export async function sendTextMessage(to: string, body: string) {
  await sendWhatsAppPayload({
    to,
    type: "text",
    text: { preview_url: false, body },
  });
}

export async function sendWebsiteButton(to: string) {
  const { websiteUrl } = getWhatsAppConfig();
  if (!websiteUrl || websiteUrl.includes("tu-sitio-web.com")) {
    return;
  }

  await sendWhatsAppPayload({
    to,
    type: "interactive",
    interactive: {
      type: "cta_url",
      body: {
        text: "También podés ver fotos, detalles completos y solicitar tu reserva desde nuestra página web:",
      },
      action: {
        name: "cta_url",
        parameters: {
          display_text: "Visitar sitio web",
          url: websiteUrl,
        },
      },
    },
  });
}

export async function sendCatalogMessage(to: string) {
  await sendWhatsAppPayload({
    to,
    type: "interactive",
    interactive: {
      type: "catalog_message",
      body: {
        text: "Explorá nuestras 25 villas y estudios boutique con fotos y tarifas directamente en el catálogo:",
      },
      footer: {
        text: "Villas y Estudios Boutique La Fortuna",
      },
      action: {
        name: "catalog_message",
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
    mimeType: metaData.mime_type.split(";")[0],
  };
}

export async function sendVoiceNoteReply(to: string, text: string): Promise<boolean> {
  const ttsKey = process.env.GOOGLE_TTS_API_KEY;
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

  const { token, phoneNumberId } = getWhatsAppConfig();
  const formData = new FormData();
  formData.append("messaging_product", "whatsapp");
  formData.append(
    "file",
    new Blob([audioBuffer], { type: "audio/ogg" }),
    "respuesta.ogg"
  );

  const uploadRes = await fetch(
    `https://graph.facebook.com/${GRAPH_VERSION}/${phoneNumberId}/media`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: formData,
    }
  );

  if (!uploadRes.ok) {
    console.error("Error subiendo audio a Meta:", await uploadRes.text());
    return false;
  }

  const { id: mediaId } = (await uploadRes.json()) as { id: string };

  await sendWhatsAppPayload({
    to,
    type: "audio",
    audio: { id: mediaId },
  });

  return true;
}
