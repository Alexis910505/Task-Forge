# Publicar TaskForge en Google Play

Guía para subir la app de Android. Lo que se hace en Play Console va en orden.

## Datos fijos

| Dato | Valor |
|---|---|
| Nombre interno (package) | `com.taskforge.app.task_forge_app` (no se puede cambiar después de la primera subida) |
| Versión | La del `pubspec.yaml` (`1.0.0`). El número de compilación lo pone GitHub Actions. |
| Política de privacidad | https://taskforge-ops.web.app/privacidad.html |
| API | https://taskforge-api-rolx.onrender.com |
| Firma | Clave de subida `upload-keystore.jks`, alias `upload`. Guardada fuera del proyecto, nunca en git. |

## Ficha de la tienda

**Nombre de la app** (máx. 30): `TaskForge`

**Descripción breve** (máx. 80):

> Tareas, órdenes de trabajo e inventario para equipos de campo y de oficina.

**Descripción completa** (máx. 4000):

> TaskForge organiza el trabajo diario de tu organización: tareas, órdenes de trabajo, equipos, inventario y rutinas, en el teléfono y en la web.
>
> Pensada para cuadrillas de campo, mantenimiento y obras públicas, y para quienes las coordinan.
>
> • Tu trabajo del día: tareas asignadas, urgentes y atrasadas, de un vistazo.
> • Evidencia con fotos y ubicación opcional para dejar constancia del trabajo hecho.
> • Funciona sin conexión: crea y actualiza tareas aunque no haya señal, y se sincroniza al volver.
> • Avisos al momento cuando te asignan una tarea o el equipo avanza.
> • Inventario de vehículos, herramientas y maquinaria con su estado y ubicación.
> • Actividad del equipo: quién se conectó y quién tiene tareas pendientes, según tu rol.
> • Cada persona ve solo lo que su rol le permite. La organización decide los permisos.
> • Entrada con correo y contraseña o con tu cuenta de Microsoft del trabajo.
>
> Las cuentas las crea la organización. Si tu empresa usa TaskForge, pide acceso al responsable de informática.

**Categoría:** Productividad (Empresa también sirve).

**Imágenes** (en `C:\Users\Alex\taskforge-play\`, no se suben a git):
- Icono 512×512: `icono-512.png`
- Gráfico destacado 1024×500: `grafico-destacado-1024x500.png`
- Capturas del teléfono (1080×1920): carpeta `capturas` (6 imágenes, se piden mínimo 2)

## Contenido de la app (formularios)

**Acceso a la app:** «Toda o parte de la funcionalidad está restringida». Dar una cuenta de prueba del sitio publicado (correo y contraseña) con un rol que vea casi todo (por ejemplo jefe de equipo), con datos de ejemplo. No usar la del super admin. Instrucciones para el revisor:

> Entra con el correo y la contraseña de abajo en la pantalla de inicio (no hace falta Microsoft). Las cuentas las crea la organización; la app no permite registrarse.

**Anuncios:** No contiene anuncios.

**Clasificación de contenido (cuestionario IARC):** categoría «Utilidad, productividad, comunicación u otra». Todas las preguntas de violencia, sexo, lenguaje, drogas y apuestas: No. «¿Los usuarios pueden interactuar o intercambiar contenido?»: Sí (comentarios y fotos entre personas de la misma organización). «¿Comparte la ubicación del usuario con otros usuarios?»: Sí (la ubicación opcional de una evidencia la ven quienes ven la tarea). «¿Permite compras digitales?»: No.

**Público objetivo:** 18 años o más. No está dirigida a niños.

**Apps gubernamentales:** No. TaskForge es un servicio para empresas; no publicarla con el nombre ni el logo de un organismo concreto.

**Seguridad de los datos:**

- ¿Recopila o comparte datos? Sí recopila. No comparte con terceros.
- ¿Cifrado en tránsito? Sí.
- ¿Los usuarios pueden pedir que se borren sus datos? Sí (a su organización o al correo de contacto de la ficha).
- Cuentas: la app no permite crear cuentas; las crea la organización. Entrada con correo y contraseña o con Microsoft.

| Tipo de dato | Recopilado | Obligatorio | Para qué |
|---|---|---|---|
| Información personal: nombre | Sí | Sí | Funcionalidad de la app, gestión de la cuenta |
| Información personal: correo | Sí | Sí | Funcionalidad de la app, gestión de la cuenta |
| Información personal: ID de usuario | Sí | Sí | Funcionalidad de la app, gestión de la cuenta |
| Fotos | Sí | No (opcional) | Funcionalidad de la app (evidencia de tareas) |
| Ubicación precisa | Sí | No (opcional) | Funcionalidad de la app (dónde se hizo el trabajo) |
| Actividad en la app: otro contenido generado (tareas, comentarios) | Sí | Sí | Funcionalidad de la app |
| Actividad en la app: interacciones (última conexión) | Sí | Sí | Funcionalidad de la app, seguridad |

Nada de lo anterior se usa para anuncios, analítica de terceros ni se vende.

## Orden de la primera publicación

1. Play Console > **Crear app**: nombre TaskForge, idioma predeterminado español, App, Gratis.
2. Rellenar la ficha, los formularios de «Contenido de la app» y la política de privacidad (arriba).
3. **Prueba interna** > Crear versión > subir `taskforge-1.0.0-1.aab` (la primera subida siempre es a mano). Aceptar «Firma de apps de Play»: Google guarda la clave final y la nuestra queda como clave de subida.
4. Añadir probadores por correo y mandarles el enlace de la prueba.
5. Si la cuenta es personal y se creó después del 13 de noviembre de 2023: pasar a **Prueba cerrada** con al menos 12 probadores durante 14 días seguidos antes de pedir el acceso a producción.
6. **Producción** > solicitar acceso > enviar a revisión.

Quien tenga instalado el APK de prueba (firmado con la clave de desarrollo) tiene que desinstalarlo antes de instalar la versión de la tienda.

## Siguientes versiones con GitHub Actions

Flujo `.github/workflows/android-release.yml` («Android para Google Play»). Se lanza a mano desde la pestaña Actions > Run workflow. Compila, revisa (`flutter analyze` y `flutter test`), firma y deja el `.aab` para descargar 30 días. Si existe la cuenta de servicio, además lo sube a la pista elegida.

Secretos del repositorio (Settings > Secrets and variables > Actions):

| Secreto | Contenido |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | `upload-keystore.jks` en base64 |
| `ANDROID_KEY_PASSWORD` | la contraseña de `key.properties` |
| `PLAY_SERVICE_ACCOUNT_JSON` | opcional: el JSON de la cuenta de servicio de Google Play |

Cuenta de servicio (opcional, para que suba sola): Google Cloud Console > crear proyecto > habilitar «Google Play Android Developer API» > Cuentas de servicio > crear > Claves > JSON. Después, en Play Console > Usuarios y permisos > invitar el correo de esa cuenta de servicio con permiso para publicar en TaskForge.

Mientras la app no esté publicada en ninguna pista, usar el estado `draft`.
