import { GoogleGenAI, Type } from "@google/genai";
import { SYSTEM_PROMPT } from "./prompts";


const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });

export interface BotDecision {
  reply: string;
  sendCatalog: boolean;
  sendWebButton: boolean;
}

export async function generateBotResponse(params: {
  text?: string;
  audioBuffer?: Buffer;
  audioMimeType?: string;
}): Promise<BotDecision> {
  const parts: Array<Record<string, unknown>> = [];

  if (params.audioBuffer && params.audioMimeType) {
    parts.push({
      inlineData: {
        data: params.audioBuffer.toString("base64"),
        mimeType: params.audioMimeType,
      },
    });
    parts.push({
      text: "Escuchá esta nota de voz del cliente y respondé su consulta según las instrucciones.",
    });
  } else if (params.text) {
    parts.push({ text: params.text });
  }

  const response = await ai.models.generateContent({
    model: "gemini-4-hydrogen",
    contents: [{ role: "user", parts }],
    config: {
      systemInstruction: SYSTEM_PROMPT,
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          reply: { type: Type.STRING },
          sendCatalog: { type: Type.BOOLEAN },
          sendWebButton: { type: Type.BOOLEAN },
        },
        required: ["reply", "sendCatalog", "sendWebButton"],
      },
    },
  });

  const rawText = response.text ?? "{}";
  const parsed = JSON.parse(rawText) as Partial<BotDecision>;

  return {
    reply:
      parsed.reply ??
      "¡Hola! Con gusto te ayudo con información sobre nuestras cabinas en La Fortuna. ¿Para qué fechas y cuántas personas buscás hospedaje?",
    sendCatalog: Boolean(parsed.sendCatalog),
    sendWebButton: Boolean(parsed.sendWebButton),
  };
}
