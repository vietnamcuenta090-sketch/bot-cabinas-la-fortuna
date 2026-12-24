// Tipos compartidos para sesiones, reservas, Gemini y funciones serverless de Vercel

export type LanguageCode = "es" | "en";

export type ChatStatus =
  | "browsing"              // Conversación normal atendida por el bot
  | "pending_availability"  // Esperando que Kendall o Erick verifiquen disponibilidad en Telegram
  | "awaiting_payment"      // Cabina apartada (30-60 min) esperando comprobante SINPE
  | "verifying_payment"     // Comprobante recibido, esperando confirmación final en Telegram
  | "confirmed";            // Reserva confirmada

export type PaymentReceiver = "kendall" | "erick";

export interface ChatTurn {
  role: "user" | "model";
  text: string;
  timestamp: number;
}

export interface BookingDraft {
  cabin: string | null;
  checkIn: string | null;
  checkOut: string | null;
  nights: number | null;
  guests: string | null;
  estimatedTotalCRC: number | null;
  notes: string | null;
}

export interface ChatSession {
  phone: string;
  clientName: string | null;
  language: LanguageCode;
  status: ChatStatus;
  paymentReceiver: PaymentReceiver | null;
  paymentIssue: boolean;      // true si Kendall o Erick marcaron que el comprobante es inválido o no llegó el pago
  confirmedAt: number | null; // Timestamp de la última reserva confirmada
  booking: BookingDraft | null;
  history: ChatTurn[];
  webButtonSent: boolean;
  followupSent: boolean;
  lastUserMessageAt: number;
  lastBotMessageAt: number;
  updatedAt: number;
}

export interface GeminiDecision {
  reply: string;
  clientName: string | null;
  language: LanguageCode;
  sendWebButton: boolean;
  requestAvailability: boolean;
  booking: BookingDraft | null;
}

// Interfaces ligeras compatibles con Vercel Serverless Functions (sin depender de @vercel/node)
export interface ApiRequest {
  method?: string;
  query: Record<string, string | string[] | undefined>;
  headers: Record<string, string | string[] | undefined>;
  body: unknown;
}

export interface ApiResponse {
  status: (code: number) => ApiResponse;
  json: (data: unknown) => void;
  send: (data: unknown) => void;
}
