type ApiRequest = {
  method?: string;
  query?: Record<string, string | string[] | undefined>;
};

type ApiResponse = {
  status: (code: number) => ApiResponse;
  setHeader: (name: string, value: string) => void;
  json: (body: unknown) => void;
  end: () => void;
};

type BlockedRange = {
  from: string;
  to: string;
};

function parseIcalDates(icsText: string): BlockedRange[] {
  const unfolded = icsText.replace(/\r?\n[ \t]/g, "");
  const events = unfolded.split("BEGIN:VEVENT").slice(1);
  const ranges: BlockedRange[] = [];

  for (const event of events) {
    const startMatch = event.match(/^DTSTART(?:;[^:]*)?:(\d{4})(\d{2})(\d{2})/m);
    const endMatch = event.match(/^DTEND(?:;[^:]*)?:(\d{4})(\d{2})(\d{2})/m);
    if (!startMatch || !endMatch) continue;

    const startDate = new Date(
      Date.UTC(Number(startMatch[1]), Number(startMatch[2]) - 1, Number(startMatch[3]))
    );
    // En iCal, DTEND es el día de check-out (exclusivo); restamos 1 día para bloquear solo noches ocupadas
    const endDate = new Date(
      Date.UTC(Number(endMatch[1]), Number(endMatch[2]) - 1, Number(endMatch[3]) - 1)
    );

    if (endDate >= startDate) {
      ranges.push({
        from: startDate.toISOString().slice(0, 10),
        to: endDate.toISOString().slice(0, 10),
      });
    }
  }

  return ranges;
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");

  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }

  const rawId = req.query?.id;
  const id = Array.isArray(rawId) ? rawId[0] : rawId;

  if (!id) {
    res.status(400).json({ hasCalendar: false, blocked: [], error: "Falta el parámetro id" });
    return;
  }

  let map: Record<string, string> = {};
  try {
    map = JSON.parse(process.env.AIRBNB_ICAL_MAP || "{}");
  } catch {
    res.status(500).json({ hasCalendar: false, blocked: [], error: "AIRBNB_ICAL_MAP inválido" });
    return;
  }

  const icsUrl = (id === "villa-romantica" && process.env.AIRBNB_ICAL_VILLA_ROMANTICA?.trim()) || map[id];
  if (!icsUrl) {
    // Para cabinas sin link todavía (Villa Romántica, Green Buddha 1 y 3, Firebush)
    res.setHeader("Cache-Control", "public, s-maxage=300");
    res.status(200).json({ id, hasCalendar: false, blocked: [] });
    return;
  }

  try {
    const response = await fetch(icsUrl, {
      headers: { "User-Agent": "VillasBoutiqueLaFortuna-Calendar/1.0" },
    });

    if (!response.ok) {
      throw new Error(`Airbnb respondió ${response.status}`);
    }

    const icsText = await response.text();
    const blocked = parseIcalDates(icsText);

    // Caché de 15 minutos en Vercel para que la web cargue rapidísimo
    res.setHeader("Cache-Control", "public, s-maxage=900, stale-while-revalidate=1800");
    res.status(200).json({
      id,
      hasCalendar: true,
      blocked,
      updatedAt: new Date().toISOString(),
    });
  } catch {
    res.status(502).json({ id, hasCalendar: false, blocked: [], error: "No se pudo consultar el calendario" });
  }
}
