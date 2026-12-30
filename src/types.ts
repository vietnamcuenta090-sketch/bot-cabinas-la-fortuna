// Tipos compartidos para sesiones, reservas, reembolsos, Gemini y funciones serverless de Vercel

export type LanguageCode = "es" | "en";

export type ChatStatus =
  | "browsing"              // Conversación normal atendida por el bot
  | "pending_availability"  // Esperando que Kendall o Erick verifiquen disponibilidad en Telegram
  | "awaiting_payment"      // Cabina apartada (30-60 min) esperando comprobante SINPE
  | "verifying_payment"     // Comprobante recibido, esperando confirmación final en Telegram
  | "pending_refund_review" // Solicitud de reembolso/reprogramación enviada a los jefes en Telegram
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

export type CalendarCheckStatus = "available" | "unavailable" | "no_calendar" | "error";

export interface RefundRequestDraft {
  originalCabin: string | null;
  originalCheckIn: string | null;
  originalCheckOut: string | null;
  originalNights: number | null;
  originalConfirmedByClient: boolean;
  reason: string | null;
  wantsReschedule: boolean;
  newCabin: string | null;
  newCheckIn: string | null;
  newCheckOut: string | null;
  newCheckInIso: string | null;   // Formato YYYY-MM-DD para consultar iCal
  newCheckOutIso: string | null;  // Formato YYYY-MM-DD para consultar iCal
  newNights: number | null;
  calendarStatus?: CalendarCheckStatus | null;
  alternativesSummary?: string | null;
  notifiedAt?: number | null;
}

export interface ChatSession {
  phone: string;
  clientName: string | null;
  language: LanguageCode;
  status: ChatStatus;
  paymentReceiver: PaymentReceiver | null;
  paymentIssue: boolean;                    // true si Kendall o Erick marcaron detalle con el comprobante
  confirmedAt: number | null;               // Timestamp de la última reserva confirmada
  booking: BookingDraft | null;
  lastConfirmedBooking: BookingDraft | null; // Se conserva incluso >24 h tras confirmar para validar cambios/reembolsos
  refundRequest: RefundRequestDraft | null;  // Borrador activo de solicitud de reembolso o reprogramación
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
  sendRefundAlert: boolean;
  booking: BookingDraft | null;
  refundRequest: RefundRequestDraft | null;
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
