# Villas Boutique La Fortuna — contexto compartido

Objetivo: aumentar reservas directas y consultas de WhatsApp sin romper producción.

Stack verificado en package.json: TypeScript, @google/genai, Vercel; compilación `npm run build` y `npm run vercel-build`.

Áreas reportadas, pendientes de auditoría: web pública, bot WhatsApp/Telegram, calendarios Airbnb, SEO y catálogo. No asumir disponibilidad ni precios sin datos verificados.

Roles: ChatGPT coordina y valida; Gemini analiza y propone cambios; Claude Free revisa cambios críticos manualmente. GitHub es la fuente compartida. No modificar main directamente. Usar ramas y PR. No añadir otra API al bot de producción. No compartir secretos, datos de clientes ni URLs privadas de calendarios con modelos. No publicar cambios sin pruebas. No activar gastos ni automatizaciones recurrentes sin límites definidos.

Estado: coordinación inicial; integración Gemini Actions y Claude aún no configuradas.
