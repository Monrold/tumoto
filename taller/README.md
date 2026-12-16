# App del taller · Tu Moto Custom

App web interna para el taller: login con contraseña, mecánicos como usuarios, tablero Kanban de servicios,
expediente por cliente y bitácora de quién hizo qué. Corre en Cloudflare Workers con D1 (base de datos).

> El repositorio es público: **nunca** pongas contraseñas ni llaves en estos archivos. Van como secretos de Cloudflare.

## Etapas

1. ✅ Login, mecánicos (admin / mecánico), Kanban, clientes y motos, bitácora.
2. ✅ Detalle de tarjeta: observaciones del mecánico, fotos (R2) y hoja de servicio en PDF.
3. ⏳ Expediente con Google Drive: carpeta por cliente y copia de fotos y PDFs.

## Publicarla desde el panel de Cloudflare (conectada a GitHub)

Workers & Pages → Create → Workers → Import a repository → `Monrold/tumoto`, con:

- **Project name:** `tumoto-taller` (igual que `name` en `wrangler.toml`)
- **Build command:** vacío
- **Deploy command:** `npx wrangler d1 migrations apply tumoto-taller --remote && npx wrangler deploy`
- **Root directory:** `taller`
- **Production branch:** la rama donde esté la app (`main` cuando se fusionen los PRs)

Luego, en Settings → Variables and Secrets, agrega el secreto `SETUP_KEY`.

## Publicarla desde tu compu (una sola vez)

Desde esta carpeta (`taller/`), con Node 20 o más nuevo:

```sh
npm install
npx wrangler login                     # abre el navegador para entrar a tu cuenta de Cloudflare
npx wrangler d1 create tumoto-taller   # copia el database_id que imprime y pégalo en wrangler.toml
npx wrangler r2 bucket create tumoto-taller-archivos   # bucket para fotos y PDFs
npm run db:migrate                     # crea las tablas en D1
npx wrangler secret put SETUP_KEY      # inventa una clave larga; solo sirve para crear tu cuenta de admin
npm run deploy                         # publica la app y te da la dirección (…workers.dev)
```

Luego abre `https://<tu-app>.workers.dev/setup`, escribe la `SETUP_KEY` y crea tu cuenta de admin.
Después de eso `/setup` deja de funcionar y das de alta a los mecánicos desde **Mecánicos**.

Recomendado: ponerle un dominio propio (por ejemplo `taller.tumotocustom.com`) desde el panel de Cloudflare.

## Hoja de servicio

La hoja de servicio usa la plantilla oficial del taller (`src/plantilla-hoja-servicio.pdf`) y llena sus campos encima. Las posiciones de cada campo están en `src/pdf.ts` (constante `P`).
El PDF se genera desde el detalle del servicio, se guarda en R2 y queda listado en la tarjeta. Incluye hasta 6 fotos.

## App en el celular y avisos

- **Instalar:** en Android, Chrome ofrece *Instalar app*. En iPhone, abre la app en Safari y toca **Compartir → Agregar a inicio**, y luego ábrela desde ese ícono.
- **Activar avisos:** entra a **Mi cuenta → Avisos en este celular → Activar avisos aquí**. Cada persona lo hace en su propio celular.
- **Qué avisa:**
  - Llegó una moto (a todos).
  - Te asignaron una moto (al mecánico).
  - Una moto quedó lista (a los admins).
  - Una entrega prometida ya va tarde (a los admins y al mecánico). Esto lo revisa un cron cada 15 minutos (`[triggers]` en `wrangler.toml`).
- **Llaves VAPID:** las genera la app sola la primera vez y las guarda en la tabla `config`. No hay que configurar secretos.

## Conexión con Google (Calendar y Drive)

1. Crea un cliente OAuth en Google Cloud con la cuenta de Gmail del taller:
   - Habilita **Google Calendar API** y **Google Drive API**.
   - En *Google Auth Platform* elige público **Externo** y luego **Publicar app**. Si se queda en modo de prueba, el permiso vence cada 7 días.
   - En *Clientes*, crea uno de tipo **Aplicación web**, con el URI de redireccionamiento `https://<tu-app>.workers.dev/google/callback`.
2. En Cloudflare (Workers y Pages → tumoto-taller → Configuración → Variables y secretos) agrega dos **secretos**: `GOOGLE_CLIENT_ID` y `GOOGLE_CLIENT_SECRET`.
3. En la app, entra como admin a **Google → Conectar Google** y acepta. Google dirá que la app "no está verificada": toca *Configuración avanzada → Ir a…*.

Qué hace la conexión:
- **Drive:** crea la carpeta `Tu Moto Taller · Clientes`, una carpeta por cliente y una subcarpeta por servicio. Copia ahí fotos, videos y hojas de servicio, al momento y con reintento cada 15 minutos. Solo usa el permiso `drive.file`, así que solo ve lo que la app crea.
- **Calendar:** solo lectura. En **Citas** se comparan las citas del día con las motos que entraron, por teléfono o por nombre. Los admins reciben avisos:
  - 8:45 a.m.: resumen de las citas del día.
  - Cada media hora, de 9:30 a.m. al cierre (7 p.m.; sábado 3 p.m.): citas que ya debieron llegar (30 min de tolerancia) y no están registradas en la app.
  - En **Citas**, cada cita sin registrar tiene **Recibir moto** (abre el formulario ya prellenado con nombre, teléfono, moto y motivo que vengan en la cita; si el teléfono ya es de un cliente, abre ese cliente) y **Recorrer cita** (la mueve en el Calendar a otro día/hora, así deja de avisar). Para recorrer hace falta el permiso `calendar.events`: si conectaste Google antes, toca **Volver a conectar** una vez.

## Roles

- **Admin:** todo lo del mecánico, más dar de alta, desactivar y cambiar contraseña a mecánicos, y ver la bitácora completa.
- **Mecánico:** ve el tablero y los expedientes, recibe motos, mueve tarjetas, edita servicios, escribe observaciones, sube fotos y genera la hoja de servicio. Solo puede borrar sus propias fotos y observaciones.

## Desarrollo local

```sh
echo 'SETUP_KEY=prueba' > .dev.vars
npm run db:migrate:local
npm run dev        # http://localhost:8787
npm run typecheck
```
