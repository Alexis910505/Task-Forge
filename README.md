# Task Forge

App de gestión de tareas y activos para equipos: una API, una web y una app móvil que comparten los mismos datos. Está online desde el 2026-11-26, toda en planes gratuitos (costo $0).

![Panel](TaskForge/02-dashboard.png)

**Funciones:** tareas y subtareas (lista y kanban) con adjuntos, tareas repetitivas (diarias, semanales, mensuales o anuales), panel y reportes, equipos y departamentos, catálogo de activos, usuarios con roles y permisos, notificaciones en tiempo real y organizaciones con su propio logo. Hay más capturas en [TaskForge/](TaskForge/).

**Entrar con Microsoft e invitaciones:** el encargado da de alta a una persona con su correo y el sistema le manda (o le muestra para copiar) un enlace de invitación; la persona entra con el mismo usuario y contraseña de Microsoft de su computadora del trabajo, o crea una contraseña. Se activa configurando la app en Microsoft Entra: ver [docs/entrar-con-microsoft.md](docs/entrar-con-microsoft.md).

**Rutinas:** listas de pasos (por ejemplo, "Apertura del local") que tocan ciertos días de la semana y se marcan cada día. Cada persona puede crear rutinas personales; supervisores, jefes y admin crean rutinas compartidas y las asignan (sin asignados, son para todos). Se guarda el historial: racha de días seguidos, % de cumplimiento de los últimos 30 días y, para quien gestiona la rutina, quién cumplió. En la web está en *Rutinas*; en el móvil, en la tarjeta *Rutinas de hoy* del panel (desde el móvil solo se crean rutinas personales).

**Tareas repetitivas:** al crear una tarea se elige si se repite. Cuando se completa, pasado el intervalo (contado desde que se completó) aparece sola en *Por hacer* una tarea nueva con los mismos datos y subtareas. Cada repetición es una tarea distinta, así que su historial y las estadísticas (cuántas veces se hizo) se conservan; se ven en el detalle de la tarea.

> El repositorio es **público**. Nunca subas contraseñas, claves ni archivos `.env.*`.

## Dónde verlo

| Qué | Dónde |
| --- | --- |
| Web (la app) | https://taskforge-ops.web.app |
| API | https://taskforge-api-rolx.onrender.com |
| Documentación de la API (Swagger) | https://taskforge-api-rolx.onrender.com/docs |
| Base de datos y archivos | [console.neon.tech](https://console.neon.tech), proyecto `taskforge` |
| Panel de la API | [dashboard.render.com](https://dashboard.render.com), servicio `taskforge-api` |
| Panel de la web | [Consola de Firebase](https://console.firebase.google.com/project/taskforge-ops/overview), Hosting |

El registro público de usuarios está desactivado. Las credenciales del administrador las tiene el responsable del proyecto; no están en el repo.

## Tecnologías

| Parte | Carpeta | Tecnologías |
| --- | --- | --- |
| API | [backend/](backend/) | NestJS 11, Prisma 6, PostgreSQL, Socket.IO (namespace `/events`), JWT de acceso y refresh, Swagger, AWS SDK S3 |
| Web | [web/](web/) | React 19, Vite 6 |
| Móvil | [mobile/](mobile/) | Flutter, GetX, Dio, socket_io_client |

## Cómo está montado online

```mermaid
flowchart LR
  W["Web<br/>Firebase Hosting"] -->|HTTPS + WebSocket| A["API NestJS<br/>Render (Docker)"]
  M["App móvil<br/>Flutter"] -->|HTTPS + WebSocket| A
  A -->|Prisma| D[("Postgres<br/>Neon")]
  A -->|S3| S[("Archivos<br/>Neon Object Storage")]
```

| Pieza | Servicio | Detalle |
| --- | --- | --- |
| Base de datos | Neon Postgres 17, AWS us-east-2 (Ohio) | La API usa la URL *pooled* (host con `-pooler`); migraciones y restauraciones usan la URL directa. |
| Archivos (adjuntos, logos) | Neon Object Storage, bucket privado `taskforge-uploads` | La API los lee del bucket y los sirve en `/uploads/...`; el bucket nunca se expone. |
| API | Render, plan free, región Ohio | Se construye con [backend/Dockerfile](backend/Dockerfile) según [render.yaml](render.yaml). Health check en `/health`. |
| Web | Firebase Hosting (plan Spark), proyecto `taskforge-ops` | Publica `web/dist` según [firebase.json](firebase.json). |

## Correr en local

Requisitos: Node 22, Docker y Flutter (solo para la app móvil).

```bash
# 1. Base de datos (Postgres 16 en el puerto 5433)
docker compose up -d postgres

# 2. API en http://localhost:3000
cd backend
cp .env.example .env
npm install
npx prisma migrate deploy
npm run prisma:seed
npm run start:dev

# 3. Web en http://localhost:5173 (redirige /api a la API local)
cd web
npm install
npm run dev

# 4. Móvil (en el emulador de Android la API local es 10.0.2.2:3000)
cd mobile
flutter run
```

Para que la app móvil use la API online:

```bash
flutter run --dart-define=API_BASE=https://taskforge-api-rolx.onrender.com
```

## Desplegar

Se trabaja en local. **Todo push a `main` se publica solo:**

1. GitHub Actions ([ci-deploy.yml](.github/workflows/ci-deploy.yml)) compila la API y la web.
2. Si la web compila, se publica en Firebase. Si la API compila, Render la publica al llegar el commit. Una no espera a la otra. Si una compilación falla, esa parte no sale y se ve en la pestaña *Actions* de GitHub.
3. Al arrancar, la API aplica sola las migraciones pendientes de Prisma ([migrate-and-start.js](backend/scripts/migrate-and-start.js)), por la conexión directa de Neon. Si una migración falla, Render mantiene la versión anterior.

Un deploy completo tarda unos 5–10 minutos. La app móvil no se publica sola: la versión para Google Play se compila a mano con el flujo *Android para Google Play* ([android-release.yml](.github/workflows/android-release.yml)). Cómo subirla a la tienda: [mobile/store/google-play.md](mobile/store/google-play.md). La política de privacidad de la tienda está en `/privacidad.html` del sitio web.

Para publicar a mano si hiciera falta: en Render, *Manual Deploy*; para la web:

```bash
cd web
VITE_API_URL=https://taskforge-api-rolx.onrender.com npm run build
cd ..
firebase deploy --only hosting --project taskforge-ops
```

El flujo necesita el secret `FIREBASE_SERVICE_ACCOUNT` en GitHub (*Settings → Secrets and variables → Actions*), con la clave JSON de una cuenta de servicio del proyecto `taskforge-ops`.

### Variables de entorno de la API

Se configuran en Render; los nombres están en [backend/.env.example](backend/.env.example).

| Variable | Valor online |
| --- | --- |
| `DATABASE_URL` | URL *pooled* de Neon (secreta) |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` | Generadas por Render (secretas) |
| `CORS_ORIGIN` | `https://taskforge-ops.web.app` |
| `PUBLIC_SIGNUP` | `false` (bloquea registro y creación de organizaciones) |
| `STORAGE_DRIVER` | `s3` (en local, `local`, que guarda en `backend/uploads/`) |
| `S3_ENDPOINT`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | Datos del bucket de Neon (secretos) |
| `S3_REGION`, `S3_BUCKET` | `us-east-2`, `taskforge-uploads` |

### Scripts útiles

- [backend/scripts/set-user-password.js](backend/scripts/set-user-password.js): cambia la contraseña de un usuario y cierra sus sesiones. Usa `DATABASE_URL`, `USER_EMAIL`, `NEW_PASSWORD` (mínimo 12 caracteres) y `ORG_SLUG` (por defecto, `default`).
- [backend/scripts/upload-files-to-s3.js](backend/scripts/upload-files-to-s3.js): sube `backend/uploads/` al bucket y verifica cada archivo.

## Límites del plan gratis

- **Render duerme la API** tras 15 minutos sin uso. La primera petición después tarda alrededor de 1 minuto; por eso la app móvil espera hasta 75 s.
- **El disco de Render no persiste.** Por eso los archivos van al bucket y no al disco.
- **Neon y Firebase** tienen cuotas gratis de almacenamiento y tráfico, de sobra para un equipo pequeño.

## Pendientes

- **Quitar "-ops" de la dirección web.** `taskforge-ops.web.app` no se puede renombrar, porque sale del ID del proyecto. Hay dos salidas gratis:
  - Crear otro sitio en el mismo proyecto, por ejemplo `taskforge.web.app` (no sabremos si el nombre está libre hasta intentarlo). Después hay que actualizar `CORS_ORIGIN` en Render.
  - Conectar un dominio propio (el dominio cuesta unos $10–15 al año).
- **Publicar en Google Play:** pasos en [mobile/store/google-play.md](mobile/store/google-play.md). Si cambia la dirección del sitio web, actualizar también la URL de la política de privacidad en Play Console.
