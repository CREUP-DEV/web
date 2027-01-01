# CREUP Web — Guía de despliegue

Guía completa para desplegar CREUP Web en un VPS con Docker, Docker Compose y NGINX con TLS.

El build siempre ocurre **en local o en CI** — el VPS solo hace pull y ejecuta imágenes ya construidas. Esto mantiene el VPS mínimo y el entorno de build reproducible.

---

## Índice

1. [Visión general de la arquitectura](#1-visión-general-de-la-arquitectura)
2. [Requisitos](#2-requisitos)
3. [Configuración inicial del VPS](#3-configuración-inicial-del-vps)
4. [Configurar Google OAuth](#4-configurar-google-oauth)
5. [Configurar NGINX con TLS](#5-configurar-nginx-con-tls)
6. [Preparar el archivo de entorno de producción](#6-preparar-el-archivo-de-entorno-de-producción)
7. [Docker Compose de producción](#7-docker-compose-de-producción)
8. [Primer despliegue](#8-primer-despliegue)
9. [Despliegues posteriores con deploy.sh](#9-despliegues-posteriores-con-deploysh)
10. [Copias de seguridad](#10-copias-de-seguridad)
11. [Monitorización](#11-monitorización)
12. [Actualizar NGINX o Docker tras el despliegue](#12-actualizar-nginx-o-docker-tras-el-despliegue)
13. [Resolución de problemas](#13-resolución-de-problemas)

---

## 1. Visión general de la arquitectura

```
Internet
    │
    ▼
 NGINX (host o servicio Docker, puertos 80 + 443)
  • Terminación TLS (Let's Encrypt)
  • Redirección HTTP → HTTPS
  • client_max_body_size 50m
  • Fija X-Real-IP y X-Forwarded-For a $remote_addr
    │
    ▼
 Red bridge de Docker
  ┌────────────────────────────────────┐
  │  app (Nitro / Node 24, port 3000) │
  │  postgres (port 5432, internal)   │
  │  redis    (port 6379, internal)   │
  └────────────────────────────────────┘
```

- NGINX puede correr en el host y hacer proxy a `127.0.0.1:APP_PORT`, o como servicio Docker dentro de un Compose raíz compartido y hacer proxy al nombre del servicio (`app:3000` o el nombre real del servicio).
- PostgreSQL y Redis **no** están expuestos al host — se comunican con `app` por la red bridge interna de Docker.
- Los uploads viven en directorios del host montados como bind mounts, por lo que sobreviven a recreaciones de contenedores.
- Las migraciones corren en un **contenedor efímero** durante cada despliegue, antes de reiniciar la app.

---

## 2. Requisitos

### En tu máquina local

- Docker con Buildx (Docker Desktop o `docker buildx install`)
- `pnpm`
- `ssh` y `git`
- Acceso a un registro de contenedores (GitHub Container Registry — GHCR — está preconfigurado)

En Windows, `deploy.sh`, `rollback.sh` y `clone-prod-db.sh` funcionan tanto desde Git Bash como desde WSL (que es lo que abre un `bash` escrito en PowerShell o cmd). Bajo WSL usan el `ssh.exe` de Windows, así que las claves y los alias de host son siempre los de `%USERPROFILE%\.ssh`, no los del `~/.ssh` de la distribución.

### En el VPS

- Ubuntu 22.04 LTS o superior (Debian 12 también funciona)
- Mínimo 1 GB de RAM; recomendados 2 GB (Node SSR + PostgreSQL + Redis)
- Acceso SSH con usuario no-root en el grupo `docker`
- Docker Engine (no Docker Desktop) y el plugin Compose
- NGINX
- `certbot` + `python3-certbot-nginx`

---

## 3. Configuración inicial del VPS

### 3a. Crear el directorio del proyecto en el VPS

```bash
# Como tu usuario de despliegue (p.ej. dockeruser)
sudo mkdir -p /opt/creup-web
sudo chown $USER:$USER /opt/creup-web
cd /opt/creup-web

# Crear los directorios de datos que se montarán como bind mounts
mkdir -p \
  data/public-uploads/og \
  data/public-uploads/inicio/imagenes \
  data/public-uploads/conocenos/imagenes \
  data/public-uploads/eventos/imagenes \
  data/public-uploads/eventos/documentos \
  data/public-uploads/prensa/imagenes \
  data/public-uploads/prensa/documentos \
  data/public-uploads/documentos/externos \
  data/public-uploads/documentos/igualdad \
  data/public-uploads/documentos/informes-economicos \
  data/public-uploads/prensa/actividad/imagenes \
  data/public-uploads/prensa/informes-areas/imagenes \
  data/admin-assets
```

#### Archivos subidos desde el admin: siempre en volúmenes, nunca en la imagen

Cada carpeta a la que sube el admin (la lista está en `ADMIN_UPLOAD_PUBLIC_PATH_BASES`,
`shared/constants/assetPaths.ts`) vive en un bind mount y la sirve en tiempo de ejecución su ruta de
`server/routes/`. El build las elimina de la salida (hook `nitro:build:public-assets` en
`nuxt.config.ts`), así que la imagen no las lleva aunque tu `public/` local tenga copias: el build se
hace desde el árbol de trabajo y esas copias, ignoradas por git, entrarían en él.

El motivo: una copia horneada entra en el manifiesto de estáticos de Nitro con el tamaño que tenía al
compilar. Si después el admin la sustituye con el mismo nombre, la respuesta sigue anunciando el
tamaño viejo y llega cortada.

En consecuencia:

- **Todas esas carpetas tienen que estar montadas**, como en `docker-compose.production.example.yml`.
  Sin montaje no hay nada en la imagen a lo que recurrir: dan 404 y lo que se sube se pierde al
  recrear el contenedor.
- **Los cambios en el `public/` local no llegan con el deploy.** Súbelos con `rsync` a
  `data/public-uploads/...` (o con `--seed`, que sincroniza `public/` entero).
- **El dossier de prensa** ya no se sube desde el admin: es la página `/prensa/dossier`, generada
  con el contenido del sitio (la foto de portada de su PDF sí se sube, en «Imágenes por defecto», y
  se guarda con las portadas por defecto de prensa, dentro del montaje `prensa/imagenes`: no
  necesita carpeta propia). Sus direcciones antiguas redirigen (301) a ella:
  `/prensa/dossier-prensa.pdf` y todo lo que cuelga de `/prensa/documentos/dossier/`, la carpeta
  donde se guardaban las subidas y a la que enlazaba la cabecera. Esos PDF ya no se sirven, pero
  siguen en el volumen y nada los borra (la migración 0018 solo elimina la tabla). **Tras el primer
  despliegue con este cambio, bórralos** en el directorio del Compose del VPS:

  ```bash
  rm -rf data/public-uploads/prensa/documentos/dossier
  ```

  Si tienes una copia local en `public/prensa/documentos/dossier/`, bórrala también: el build la
  excluye, pero `deploy.sh --seed` sincroniza `public/` entero con `data/public-uploads/` y la
  devolvería al volumen. La de `public/prensa/dossier-prensa.pdf` ya no se usa (el build la
  elimina de la salida) y se puede borrar.

Para montar una carpeta que hasta ahora vivía solo dentro del contenedor, sácala antes, porque montar
una carpeta vacía tapa lo que hubiera (sustituye `<carpeta>`, p. ej. `prensa/actividad/imagenes`):

```bash
# En el directorio del Compose del VPS, con la app en marcha
mkdir -p data/public-uploads/<carpeta>
docker compose cp app:/app/.output/public/<carpeta>/. data/public-uploads/<carpeta>/
sudo chown -R 1000:1000 data/public-uploads/<carpeta>
# Después: añadir el montaje al Compose y recrear solo la app
docker compose up -d app
```

> **Despliegue con la migración 0016 (actividad pasa a Prensa).** La migración reescribe las rutas
> guardadas en la base de datos de `/transparencia/...` a `/prensa/...`, y las URLs antiguas siguen
> funcionando indefinidamente vía 301 en `routeRules`.
>
> Mueve los ficheros y cambia los dos montajes del Compose (`transparencia/...` → `prensa/...`)
> **antes** de lanzar `deploy.sh`. El script crea al empezar las carpetas que monta el Compose, así
> que mueve el contenido, no la carpeta (un `mv` de la carpeta sobre una que ya existe la anida
> dentro):
>
> ```bash
> mkdir -p data/public-uploads/prensa/actividad/imagenes data/public-uploads/prensa/informes-areas/imagenes
> mv data/public-uploads/transparencia/actividad/imagenes/*      data/public-uploads/prensa/actividad/imagenes/
> mv data/public-uploads/transparencia/informes-areas/imagenes/* data/public-uploads/prensa/informes-areas/imagenes/
> ```
>
> Migrar antes de mover deja la base de datos apuntando a `/prensa/...` con los ficheros aún en
> `/transparencia/...`: todas las imágenes dan 404 en ese intervalo.

### 3b. Copiar los archivos del proyecto al VPS

Solo necesitas tres archivos en el VPS — la imagen de la app se descarga del registro:

```bash
# Desde tu máquina local
scp docker-compose.production.example.yml dockeruser@tu-vps:/opt/creup-web/docker-compose.yml
scp -r docker/ dockeruser@tu-vps:/opt/creup-web/docker/
```

El directorio `docker/` contiene `postgres/init/001-extensions.sql`, que se ejecuta en el primer arranque de PostgreSQL para instalar `pg_trgm`.

### 3c. Autenticarse en GHCR desde el VPS (si usas imagen privada)

```bash
# En el VPS
echo "TU_GITHUB_PAT" | docker login ghcr.io -u TU_GITHUB_USERNAME --password-stdin
```

---

## 4. Configurar Google OAuth

El panel de administración usa Google OAuth. Necesitas un proyecto de Google Cloud con credenciales OAuth.

1. Ve a [console.cloud.google.com](https://console.cloud.google.com) → APIs y servicios → Credenciales.
2. Crea un **OAuth 2.0 Client ID** (aplicación web).
3. Añade tu dominio de producción a **Authorized JavaScript origins**: `https://www.creup.es`
4. Añade la URL de callback a **Authorized redirect URIs**: `https://www.creup.es/api/auth/callback/google`
5. Copia el Client ID y el Client Secret en tu `.env` como `GOOGLE_CLIENT_ID` y `GOOGLE_CLIENT_SECRET`.

### Cuentas de Google y sus accesos

Cada acceso queda ligado al identificador de la cuenta de Google (`admin_access.google_sub`) la primera vez que esa cuenta entra. Desde entonces manda el identificador y no la dirección:

- **Cuenta renombrada en Google:** entra igual, y Accesos pasa a mostrar la dirección nueva.
- **Cuenta borrada y creada otra vez con la misma dirección:** no entra (`identity_conflict`) hasta que una persona de `NUXT_ADMIN_EMAILS` pulse «Volver a vincular» en Accesos.
- **Dos cuentas que intercambian sus direcciones:** no entra ninguna. Pulsa «Volver a vincular» en las dos entradas antes de que vuelvan a entrar.
- **Dirección nueva añadida en Accesos antes de renombrar la cuenta:** al entrar, las dos entradas se unen en la nueva. Si la nueva está desactivada, la cuenta no entra.
- **Direcciones de `NUXT_ADMIN_EMAILS`:** entran siempre, también recreadas. Si se renombra una, hay que cambiarla también en la variable.

Antes de desplegar esta versión por primera vez, comprueba que no hay usuarios unidos a dos cuentas de Google. Si los hay, no podrán entrar hasta que se vuelvan a vincular:

```sql
SELECT COUNT(*) FROM (SELECT user_id FROM accounts WHERE provider_id = 'google' GROUP BY user_id HAVING COUNT(*) > 1) d;
```

---

## 5. Configurar NGINX con TLS

### 5a. Config HTTP inicial (necesaria para que Certbot emita el certificado)

Crea `/etc/nginx/sites-available/creup`:

```nginx
server {
    listen 80;
    listen [::]:80;
    server_name creup.es www.creup.es;

    # ACME challenge de Certbot
    location /.well-known/acme-challenge/ {
        root /var/www/html;
    }

    location / {
        return 301 https://$host$request_uri;
    }
}
```

Actívalo:

```bash
sudo ln -s /etc/nginx/sites-available/creup /etc/nginx/sites-enabled/creup
sudo nginx -t && sudo systemctl reload nginx
```

### 5b. Obtener el certificado TLS

```bash
sudo certbot --nginx -d creup.es -d www.creup.es \
  --non-interactive --agree-tos -m admin@creup.es
```

Certbot modificará la config de NGINX automáticamente y configurará la renovación automática.

### 5c. Sustituir por la config completa de producción

Usa la plantilla incluida como base:

```bash
sudo cp /opt/creup-web/deploy/nginx/creup.production.example.conf \
        /etc/nginx/sites-available/creup
```

Edita la copia para ajustar `server_name`, rutas de certificado y upstream si es necesario.

La plantilla ya gestiona la redirección HTTP→HTTPS, los upgrades de WebSocket y las cabeceras críticas `X-Forwarded-For` y `X-Real-IP`. El requisito clave de seguridad es que ambas se asignen a `$remote_addr` (IP del cliente directo), **sin acumular** — así el rate limiter y la detección de IP ven la IP real:

```nginx
# CRÍTICO: sobreescribir, no acumular, para que Nitro vea exactamente una IP.
proxy_set_header X-Forwarded-For $remote_addr;
proxy_set_header X-Real-IP       $remote_addr;
```

La aplicación prefiere `X-Real-IP` sobre `X-Forwarded-For` cuando la conexión llega desde un proxy de confianza (`NUXT_TRUSTED_PROXY_CIDRS`), siempre que NGINX sobrescriba esa cabecera con `$remote_addr`. Si solo está disponible `X-Forwarded-For`, se recorre de derecha a izquierda omitiendo los saltos de proxy de confianza.

Refuerzo adicional para el bloque HTTPS:

```nginx
# Refuerzo TLS
ssl_protocols TLSv1.2 TLSv1.3;
ssl_prefer_server_ciphers off;
ssl_session_cache shared:SSL:10m;
ssl_session_timeout 1d;
ssl_session_tickets off;
ssl_stapling on;
ssl_stapling_verify on;
resolver 1.1.1.1 8.8.8.8 valid=300s;
resolver_timeout 5s;

# HSTS: la app ya envía esta cabecera vía nuxt-security (Strict-Transport-Security: max-age=31536000; includeSubdomains).
# No añadirla también en NGINX para evitar cabeceras duplicadas.

# Ajuste de buffering del proxy
proxy_buffering on;
proxy_buffer_size 8k;
proxy_buffers 8 8k;
proxy_busy_buffers_size 16k;

# Endpoint de health: solo permite peticiones directas (no proxiadas).
# La app rechaza peticiones con X-Forwarded-For con un 404.
# No exponer /health a internet a través de NGINX:
location /health {
    deny all;
}
```

Recarga NGINX:

```bash
sudo nginx -t && sudo systemctl reload nginx
```

---

## 6. Preparar el archivo de entorno de producción

En el VPS, crea `/opt/creup-web/.env`. Parte del `.env.example` del proyecto y rellena todos los valores:

```bash
cd /opt/creup-web
# Copiar .env desde tu máquina local
scp .env dockeruser@tu-vps:/opt/creup-web/.env
# O crearlo directamente en el VPS
nano .env
```

**Valores críticos para producción:**

```env
# ── Application ──
# Site origin — all server-side URL generation and auth use this.
# docker-compose.production.example.yml injects NUXT_SITE_URL from this.
# Use the canonical origin, the one that answers without redirecting.
NUXT_SITE_URL=https://www.creup.es
APP_SECRET=<output of: openssl rand -base64 32>

# ── Admin access ──
NUXT_ADMIN_EMAILS=yourname@gmail.com
GOOGLE_CLIENT_ID=<from Google Cloud Console>
GOOGLE_CLIENT_SECRET=<from Google Cloud Console>
# Optional: lets the Intranet close every session of an account (see below).
SESSION_REVOKE_TOKEN=<output of: openssl rand -base64 32, not shared with other apps>

# ── PostgreSQL ──
POSTGRES_USER=creup
POSTGRES_PASSWORD=<strong random password>
POSTGRES_DB=creup
DATABASE_URL=postgresql://creup:<POSTGRES_PASSWORD>@postgres:5432/creup?schema=public

# ── Redis ──
REDIS_PASSWORD=<strong random password>
NUXT_REDIS_URL=redis://:REDIS_PASSWORD@redis:6379

# ── Deploy ──
APP_PORT=3000
APP_PUBLIC_UPLOADS_DIR=./data/public-uploads
APP_ADMIN_ASSETS_DIR=./data/admin-assets
APPLY_MIGRATIONS_ON_DEPLOY=true

# ── Compose deploy ──
COMPOSE_APP_SERVICE=app
COMPOSE_POSTGRES_SERVICE=postgres
COMPOSE_NGINX_SERVICE=nginx

# ── SMTP (required for contact form and newsletter) ──
NUXT_SMTP_HOST=smtp.example.com
NUXT_SMTP_PORT=587
NUXT_SMTP_SECURE=false
NUXT_SMTP_USER=noreply@creup.es
NUXT_SMTP_PASS=<smtp password>
NUXT_SMTP_FROM_EMAIL=noreply@creup.es
NUXT_SMTP_TO_EMAIL=info@creup.es
NUXT_SMTP_PRESS_EMAIL=prensa@creup.es

# ── Google Calendar ──
NUXT_GOOGLE_CALENDAR_API_KEY=<api key>
NUXT_GOOGLE_CALENDAR_ID=<calendar id>

# ── External API ──
NUXT_EXTERNAL_API_BASE_URL=https://api.example.com
NUXT_EXTERNAL_ASSET_BASE_URL=https://assets.example.com
# Allowlist of origins the asset proxy may fetch — this is the SSRF boundary: only these
# origins are ever requested, and redirects are re-validated against the same set. Internal
# origins (e.g. http://intranet reaching the Docker network directly) are supported by
# design; the proxy intentionally does NOT block private/RFC1918 resolved IPs, since that
# would break those fetches. The proxy can relay ANY path on an allowed origin (subject to
# content-type and size checks), so allowed origins must not expose sensitive assets at
# guessable image/PDF paths.
NUXT_EXTERNAL_ASSET_PROXY_ALLOWED_ORIGINS=https://assets.example.com,https://api.example.com
NUXT_EXTERNAL_ASSET_PROXY_TIMEOUT_MS=10000
NUXT_EXTERNAL_ASSET_PROXY_IMAGE_MAX_BYTES=15728640
NUXT_EXTERNAL_ASSET_PROXY_PDF_MAX_BYTES=41943040
NUXT_EXTERNAL_API_CACHE_MAX_AGE_SECONDS=60
NUXT_EXTERNAL_API_CACHE_STALE_SECONDS=300

# ── Trusted proxy CIDRs ──
# Only connections from these ranges have X-Forwarded-For / X-Real-IP honored.
# When NGINX is a Docker service on the same stack, add that network's subnet or
# the app discards the header and the rate limiter buckets EVERY visitor under
# the NGINX container's IP. Check the real subnet, it is not always 172.17:
#   docker network inspect <project>_default --format '{{range .IPAM.Config}}{{.Subnet}}{{end}}'
NUXT_TRUSTED_PROXY_CIDRS=127.0.0.1/32,::1/128,172.18.0.0/16

# ── Cloudflare Turnstile (anti-spam on public forms) ──
NUXT_TURNSTILE_SECRET_KEY=<secret key>
NUXT_PUBLIC_TURNSTILE_SITE_KEY=<site key>
# Public forms (contact, newsletter) require a valid Turnstile token in EVERY
# environment. ALLOW_INSECURE_FORMS=true skips that check, for local development or
# automated tests only. Never set it in staging or production: combined with real SMTP
# it turns the public forms into an open spam relay.
# ALLOW_INSECURE_FORMS=true

# ── Analytics ──
NUXT_UMAMI_HOST=https://umami.creup.es
NUXT_UMAMI_ID=<your umami site id>
```

`SESSION_REVOKE_TOKEN` abre `POST /api/internal/sessions/revoke`, con el que la Intranet cierra de golpe las sesiones de una cuenta. Sin la variable, o con menos de 32 caracteres, responde 503. La llamada va por la red de Docker (`http://web-app:3000`); NGINX responde 404 a `/api/internal/` desde fuera.

```bash
curl -X POST http://web-app:3000/api/internal/sessions/revoke \
  -H "Authorization: Bearer $SESSION_REVOKE_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"google_sub":"<identificador de Google>"}'
```

Responde `{"matched":true}` si la cuenta había entrado alguna vez y `{"matched":false}` si no.

La URL pública incrustada en la imagen al compilar debe ser el origen real del sitio. `bash ./deploy.sh` pasa a `docker build` el valor `NUXT_DEPLOY_SITE_URL` si está definido en tu `.env` local; si no, usa `NUXT_SITE_URL`. Así puedes mantener `NUXT_SITE_URL=http://localhost:3000` en el entorno desde el que lanzas el build y definir `NUXT_DEPLOY_SITE_URL=https://www.creup.es` solo para esa fase; en el VPS, el contenedor sigue leyendo `NUXT_SITE_URL` del `.env` de producción (runtime). Esto vale para `bash ./deploy.sh --build`; la imagen que construye CI toma estos valores de las variables del repositorio en GitHub (sección 9, «Imagen construida en GitHub Actions»).

Usa siempre el origen canónico, el que responde sin redirigir (`https://www.creup.es`). De ese valor salen `canonical`, `hreflang`, `og:url` y `og:image`, y queda grabado en la imagen: `NUXT_SITE_URL` no lo cambia al arrancar. Para corregirlo hay que construir otra imagen, con otra etiqueta, porque CI no sobrescribe las que ya existen.

`deploy.sh` exige que `NUXT_SITE_URL` esté definido en el `.env` que carga (aunque sea `http://localhost:3000` en tu portátil). Si usas Umami, `NUXT_UMAMI_HOST` y `NUXT_UMAMI_ID` también deben estar presentes durante `docker build` o `bash ./deploy.sh`, no solo al arrancar el contenedor. El módulo `nuxt-umami` y la CSP de Nuxt se resuelven en compilación.

> **Seguridad:** El archivo `.env` contiene secretos. Permisos recomendados `600`:
>
> ```bash
> chmod 600 /opt/creup-web/.env
> ```

---

## 7. Docker Compose de producción

El archivo `docker-compose.production.example.yml` es la plantilla de Compose para producción. Cópialo a `docker-compose.yml` en el directorio del proyecto en el VPS si aún no lo has hecho:

```bash
mv docker-compose.production.example.yml docker-compose.yml
```

El archivo Compose define:

| Servicio   | Imagen                        | Notas                              |
| ---------- | ----------------------------- | ---------------------------------- |
| `app`      | `ghcr.io/CREUP-DEV/web:<tag>` | Nitro SSR + BullMQ worker          |
| `postgres` | `postgres:18-alpine`          | Volumen de datos + scripts de init |
| `redis`    | `redis:8-alpine`              | Persistencia AOF + contraseña      |

**Los servicios no están expuestos a la red del host** salvo `app` en `APP_PORT` (por defecto `3000`) cuando NGINX corre en el host. Si NGINX corre como servicio Docker, lo normal es no publicar `APP_PORT` y hacer proxy por la red interna al puerto `3000` del contenedor.

El healthcheck de la app se define en el `Dockerfile` (`/health/ready`: base de datos y Redis); el Compose lo hereda de la imagen. Solo añade `healthcheck:` en Compose si necesitas sobrescribirlo para un entorno concreto. `APP_PORT` es el puerto publicado en el host; dentro del contenedor Nitro escucha en `3000`.

También es válido que este proyecto viva como archivo incluido desde un Compose raíz compartido:

```yaml
include:
  - web/docker-compose.yml
```

En ese caso:

- `COMPOSE_DIR` debe apuntar al directorio del Compose raíz.
- `COMPOSE_APP_SERVICE` debe ser el nombre real del servicio web.
- `COMPOSE_POSTGRES_SERVICE` debe ser el servicio PostgreSQL compartido si las migraciones dependen de él.
- `COMPOSE_NGINX_SERVICE` debe ser el servicio NGINX si vive en el mismo Compose.
- `deploy.sh` recrea solo `COMPOSE_APP_SERVICE`; no ejecutes un `docker compose up -d` global.
- La imagen se referencia como `${WEB_IMAGE:-…}`, nunca como un `${IMAGE}` genérico, para que no colisione en un `.env` compartido. `deploy.sh` / `rollback.sh` ya exportan `WEB_IMAGE`.

---

## 8. Primer despliegue

### 8a. En tu máquina local — configurar variables de despliegue

Tu `.env` local debe incluir:

```env
VPS_HOST=dockeruser@ip-o-hostname-del-vps
REMOTE_DIR=/opt/creup-web

# Si el compose remoto vive fuera de REMOTE_DIR, por ejemplo en un Compose raíz compartido
COMPOSE_DIR=/opt/compose-root
COMPOSE_APP_SERVICE=app
COMPOSE_POSTGRES_SERVICE=postgres
COMPOSE_NGINX_SERVICE=nginx

# Credenciales GHCR (o usa docker login ghcr.io manualmente)
GHCR_USERNAME=tu-usuario-github
GHCR_TOKEN=ghp_xxxxxxxxxxxxxxxxxxxx

IMAGE_NAME=ghcr.io/creup-dev/web
DOCKER_PLATFORM=linux/amd64
APPLY_MIGRATIONS_ON_DEPLOY=true
DEPLOY_IMAGE_RETENTION=2

# Si activas Umami, estas variables se inyectan también en el build
NUXT_UMAMI_HOST=https://umami.creup.es
NUXT_UMAMI_ID=<your umami site id>
```

### 8b. Dar permisos de ejecución al script

```bash
chmod +x deploy.sh
```

### 8c. Ejecutar el primer despliegue

```bash
bash ./deploy.sh
```

Qué hace paso a paso:

1. Carga las variables desde `.env` local.
2. Espera a que GHCR tenga la imagen que CI construye para el commit (sin secretos baked — toda la config es runtime). Con `--build`, la construye y la publica en GHCR él mismo (sección 9).
3. Conecta por SSH al VPS.
4. `docker compose pull "$COMPOSE_APP_SERVICE"` — descarga la nueva imagen en el VPS.
5. Arranca `postgres` si no está en marcha (necesario para las migraciones).
6. Ejecuta `docker compose run --rm "$COMPOSE_APP_SERVICE" /app/ops/migrate.mjs` — aplica las migraciones Drizzle pendientes de forma atómica (el advisory lock evita ejecuciones concurrentes).
7. Ejecuta `docker compose run --rm "$COMPOSE_APP_SERVICE" /app/ops/seed-content.mjs` — backfill idempotente de las traducciones de contenido del seed (etiquetas, carrusel, enlaces, documentos de igualdad) sobre las filas existentes (`onConflictDoNothing`). No es destructivo: así un idioma nuevo aparece sin recurrir al seed completo. Se ejecuta junto a las migraciones (`APPLY_MIGRATIONS_ON_DEPLOY`).
8. `docker compose up -d "$COMPOSE_APP_SERVICE"` — recrea solo la app.
9. Recarga NGINX si `COMPOSE_NGINX_SERVICE` existe en el Compose.
10. Elimina en el VPS las imágenes antiguas de `IMAGE_NAME`, conservando las `DEPLOY_IMAGE_RETENTION` más recientes.

### 8d. Seed inicial (solo la primera vez)

Para producción, lo más seguro es entrar directamente al panel de administración y crear el contenido desde allí, en lugar de ejecutar el seed (que es destructivo).

Si aun así necesitas el seed, ejecuta un contenedor efímero en el VPS:

```bash
# En el VPS
cd /opt/creup-web
docker compose run --rm \
  -e NODE_ENV=production \
  -e ALLOW_PRODUCTION_SEED=true \
  app /app/ops/seed.mjs --confirm
```

El seed se ejecuta dentro de una única transacción (si falla, revierte por completo) y solo corre si el host de `DATABASE_URL` es local o el servicio Docker `postgres`. Si la base de datos de producción usa otro host (p. ej. un Postgres gestionado externo), añade `-e ALLOW_SEED_WIPE=true` al comando.

El seed borra y regenera el contenido editorial, incluidas las campañas de newsletter y sus entregas. Lo único que respeta son `newsletter_subscribers` y `newsletter_subscription_events`: son la evidencia de consentimiento RGPD y la lista de suscripción, y no se pueden reconstruir. Ejecutar el seed no da de baja a nadie ni obliga a reconfirmar.

### 8e. Verificar el despliegue

```bash
# Health check directo (la app rechaza peticiones proxiadas a /health)
curl "http://127.0.0.1:${APP_PORT:-3000}/health"
# Esperado: {"status":"ok","timestamp":"...","checks":{"database":"ok","redis":"ok","externalApi":"ok","smtp":"ok"}}

# Por dominio público (NGINX bloquea /health → 404)
curl -I https://creup.es/health

# Panel de administración
open https://creup.es/admin
```

---

## 9. Despliegues posteriores con deploy.sh

Para cada nueva versión, haz push a `main` y lanza:

```bash
bash ./deploy.sh
```

Por defecto el script no construye nada: despliega la imagen que CI publicó para el commit en el que estás (sección «Imagen construida en GitHub Actions»), y si CI aún no ha terminado, la espera. Tampoco ejecuta `pnpm verify`, porque CI ya pasó esas comprobaciones sobre ese mismo commit.

Con `--build` construye la imagen en local, como antes de que existiera la de CI: para desplegar un commit que no está en `origin/main`, un árbol con cambios sin commitear o un commit anterior de un push. Mientras `pnpm verify` comprueba el árbol (lint, formato, tipos, i18n y tests, en paralelo), el script construye la imagen en segundo plano en el Docker local, y solo la sube a GHCR cuando las dos cosas han ido bien: nada que falle la verificación llega al registro. Si `pnpm verify` ya pasó sobre ese mismo árbol (un deploy que falló en el VPS y se repite, o un verify lanzado a mano justo antes), no lo repite. Variables útiles:

| Variable                      | Efecto                                                                                                   |
| ----------------------------- | -------------------------------------------------------------------------------------------------------- |
| `DEPLOY_IMAGE_WAIT=<s>`       | cuánto espera a la imagen de CI (900 s por defecto)                                                      |
| `IMAGE` / `IMAGE_TAG`         | sin `--build`, despliega esa imagen de GHCR (tiene que estar ya); con `--build`, la etiqueta a construir |
| `DEPLOY_SKIP_VERIFY=1`        | con `--build`, no ejecuta `pnpm verify`                                                                  |
| `DEPLOY_REVERIFY=1`           | con `--build`, lo ejecuta aunque ya pasara sobre este árbol                                              |
| `DEPLOY_BUILD_AFTER_VERIFY=1` | con `--build`, construye después de verificar, no a la vez (para un equipo justo de memoria)             |

El script aplica las migraciones antes de recrear el contenedor de la app, por lo que no hay ventana de tiempo en que el nuevo código corra contra un esquema antiguo. Justo antes de migrar hace un `pg_dump -Fc` de la base de datos de la web (su nombre sale del `DATABASE_URL` de `PROD_ENV_FILE`, por defecto `web/.env` dentro de `COMPOSE_DIR`, igual que en `clone-prod-db.sh`) en `DEPLOY_DUMP_DIR` (por defecto `backups/db`, relativo a `COMPOSE_DIR`), como `<bd>-predeploy-<fecha UTC>.dump`, y conserva los últimos `DEPLOY_DUMP_RETENTION` (10). Sin dump no hay migración: si `pg_dump` falla, el despliegue se detiene antes de tocar el esquema. Si la app no arranca sano después de migrar, el script dice qué dump usar y si `rollback.sh` lo va a rechazar.

Antes arranca las dependencias de la app (el PostgreSQL compartido y Redis) solo si están paradas, con `--no-recreate`, y espera a que estén sanas. Las migraciones, los seeds y la app se lanzan con `--no-deps`: así un despliegue de la web nunca recrea el PostgreSQL que comparten todos los proyectos, aunque su configuración haya cambiado. Tras recrear la app espera hasta 150 s a que esté `healthy`; si no lo está, muestra los últimos logs y termina con error sin tocar `WEB_IMAGE`.

Tras arrancar correctamente, el script limpia imágenes Docker antiguas de la app en el VPS. Por defecto conserva las 2 imágenes más recientes de `IMAGE_NAME`, y nunca borra la desplegada ni la guardada para el rollback. Puedes aumentar el margen para rollback con `DEPLOY_IMAGE_RETENTION=3` o desactivar la limpieza con `DEPLOY_IMAGE_RETENTION=0`.

El script remoto se lee por la entrada estándar, así que todos los `docker compose` que lanza leen de `/dev/null`: un `docker compose exec` sin eso se come el resto del script, y la recarga de nginx o la limpieza de imágenes no llegaban a ejecutarse. Si el lado remoto no llega al final, `deploy.sh` termina con error.

La imagen se etiqueta con los 8 primeros caracteres del commit, los mismos en tu equipo y en GitHub Actions (las de antes del 12 de diciembre de 2026 llevan los que diera `git rev-parse --short`, normalmente 7). Si hay cambios sin commitear, la etiqueta pasa a ser `<commit>-dirty-<fecha>` y el script lo avisa, para no pisar la imagen de un despliegue limpio de ese commit (la que puede apuntar el fichero de rollback). Las etiquetas nunca se suben dos veces: con `--build`, si GHCR ya tiene la del commit (la publicó CI o un despliegue anterior), el script lo avisa, no construye ni publica nada y despliega esa imagen, tras `pnpm verify`; `latest` no se mueve. Cada paso indica los segundos transcurridos desde el inicio, y el lado remoto los suyos. Antes de recargar NGINX se comprueba su configuración con `nginx -t`: `nginx -s reload` sale con 0 aunque la nueva no valga, así que un error de configuración hace fallar el despliegue en vez de pasar inadvertido.

La imagen de producción es la etapa `runner` del `Dockerfile` (distroless, sin shell ni `node` en el `PATH`: el binario es `/nodejs/bin/node`), y debe seguir siendo la última etapa, porque un build sin `--target` construye la última. Hasta noviembre de 2026 la última era `runner-debug`, así que producción corría la imagen de depuración con el `node_modules` entero (1,2 GB frente a 312 MB). La imagen no lleva `node_modules` aparte del que Nitro copia en `.output`: las migraciones, los seeds y la purga de caché van empaquetados con sus dependencias (`pnpm build:ops`, `scripts/build-ops.mjs`).

El build de producción no genera sourcemaps del servidor (nada los lee y eran la parte más pesada del bundle de Nitro, en tiempo y en memoria). `deploy-local.sh` sí los pide (`NUXT_SERVER_SOURCEMAPS=true`), porque su stack arranca Node con `--enable-source-maps`.

**Nota:** Docker Compose `up -d` para el contenedor antiguo antes de arrancar el nuevo. Para un sitio de bajo tráfico este hueco de ~2 segundos es aceptable; zero-downtime real requeriría un load balancer con réplicas.

### Imagen construida en GitHub Actions

En cada push a `main` que pasa el CI, el job `Production image` de `.github/workflows/ci.yml` construye la imagen del último commit del push y la publica en GHCR como `ghcr.io/creup-dev/web:<8 primeros caracteres del commit>`. Los commits anteriores del mismo push no tienen imagen de CI: se despliegan con `--build`. El job no toca `latest` ni el VPS. Un `bash ./deploy.sh` sin argumentos despliega esa imagen:

1. Se para al principio si hay cambios sin commitear (la imagen de CI es la del commit, no la de tu árbol) o si el commit no está en `origin/main` (hace antes un `git fetch origin main`).
2. Si GHCR ya tiene la imagen, la despliega. Si no, mira cada 15 s si aparece, hasta `DEPLOY_IMAGE_WAIT` segundos (900 por defecto), y una vez por minuto pregunta a la API pública de GitHub por el run de CI de ese commit. Se para antes del VPS si el run falló o si no hay run (un commit anterior de un push, que nunca tendrá imagen; para la punta de `origin/main` espera 90 s, lo que tarda GitHub en registrar un push).
3. Con la imagen en GHCR, despliega como siempre. Ctrl-C durante la espera no toca nada.

La imagen de CI sale del checkout, no de tu disco: lo que esté en `.gitignore` no llega a ella. Por eso `public/marca` (los logos y el PDF del MIC, el banner de la newsletter) está en git.

Configuración en GitHub, una sola vez:

- Variables del repositorio (Settings → Secrets and variables → Actions → Variables), con los mismos valores que tu `.env` local: `NUXT_UMAMI_HOST` y `NUXT_UMAMI_ID`, y `NUXT_DEPLOY_SITE_URL` con el origen canónico (`https://www.creup.es`, que es también el valor si falta la variable). Son valores públicos (la página los manda a cada visitante). Sin las de Umami la imagen sale sin analítica.
- En el paquete `ghcr.io/creup-dev/web` (Package settings → Manage Actions access), el repositorio `CREUP-DEV/web` con rol `Write`. Si no, el push con el `GITHUB_TOKEN` del job falla.

### Rollback

Cada despliegue guarda la imagen que estaba corriendo en `.last_web_image` dentro del directorio de Compose del VPS, solo si estaba sana: tras un despliegue fallido conserva la última buena. Para volver a esa imagen desde tu ordenador (el rollback espera a que la app esté sana):

```bash
bash ./rollback.sh
```

Hasta diciembre de 2026 el fichero era `.last_app_image`, que la Intranet escribía en el mismo directorio y podía apuntar a su imagen. Ya no se lee ni se escribe: hasta el primer despliegue que cree `.last_web_image`, `rollback.sh` sin argumentos se para y pide una etiqueta. `deploy.sh` y `rollback.sh` solo aceptan imágenes de `IMAGE_NAME`, por etiqueta o por digest.

También puedes volver a una etiqueta concreta:

```bash
IMAGE_TAG=<etiqueta-anterior> bash ./rollback.sh
```

O ejecutar el rollback manual en el VPS:

```bash
# En el VPS
cd /opt/creup-web
WEB_IMAGE=ghcr.io/creup-dev/web:<etiqueta-anterior> docker compose up -d --no-deps "$COMPOSE_APP_SERVICE"
```

Las migraciones son **unidireccionales** (nunca edites archivos de migración existentes). Si una migración debe revertirse, escribe una nueva migración que deshaga el cambio.

Por eso `rollback.sh` compara el journal de migraciones de la imagen (`/app/drizzle/meta/_journal.json`) con las aplicadas en la base de datos (`drizzle.__drizzle_migrations`), y se niega a volver a una imagen que no conoce alguna de ellas: podría leer mal los datos o romperse con el esquema nuevo. Hay dos salidas:

- Restaurar primero el dump previo al despliegue y después hacer el rollback:

  ```bash
  # En el VPS, en COMPOSE_DIR, con la app parada
  docker compose stop app
  docker compose exec -T postgres sh -c 'exec pg_restore -U "$POSTGRES_USER" -d <bd> --clean --if-exists' \
    < backups/db/<bd>-predeploy-<fecha>.dump
  ```

  Luego, desde tu ordenador, `bash ./rollback.sh`.

- `bash ./rollback.sh --force`, si sabes que la versión anterior funciona con las migraciones nuevas (por ejemplo, una que solo añade una tabla).

---

## 10. Copias de seguridad

### PostgreSQL

El enfoque más fiable es `pg_dump` como tarea cron en el VPS:

```bash
# /opt/creup-web/scripts/backup-db.sh
#!/usr/bin/env bash
set -euo pipefail

BACKUP_DIR="/opt/creup-web/backups/postgres"
TIMESTAMP=$(date +%Y%m%d_%H%M%S)
FILENAME="${BACKUP_DIR}/creup_${TIMESTAMP}.sql.gz"

mkdir -p "$BACKUP_DIR"

docker exec web-postgres pg_dump \
  -U creup -d creup --no-owner --no-acl \
  | gzip > "$FILENAME"

# Conservar solo los últimos 14 días
find "$BACKUP_DIR" -name "*.sql.gz" -mtime +14 -delete

echo "Backup guardado: $FILENAME"
```

```bash
chmod +x /opt/creup-web/scripts/backup-db.sh

# Añadir al crontab (diario a las 03:00)
crontab -e
# 0 3 * * * /opt/creup-web/scripts/backup-db.sh >> /var/log/creup-backup.log 2>&1
```

Restaurar desde backup:

```bash
gunzip -c backup.sql.gz \
  | docker exec -i web-postgres psql -U creup -d creup
```

Para el sentido inverso —traer producción a un entorno de desarrollo— usa `clone-prod-db.sh` (ver README, "Clonar producción en local"), que envuelve este mismo `pg_dump` sobre SSH, el `rsync` de `data/` de más abajo y un `pnpm db:migrate`.

### Archivos subidos

Los archivos de administración viven en `./data/public-uploads` y `./data/admin-assets` en el VPS. Haz backup con `rsync` o `tar`:

```bash
# Ejemplo: rsync a un servidor de almacenamiento externo
rsync -az --delete \
  /opt/creup-web/data/ \
  backup-user@servidor-storage:/backups/creup-web/data/
```

---

## 11. Monitorización

### El endpoint de health

`GET /health` comprueba base de datos, Redis, API externa y SMTP, y devuelve:

```json
{
  "status": "ok",
  "timestamp": "2026-04-12T12:00:00.000Z",
  "checks": {
    "database": "ok",
    "redis": "ok",
    "externalApi": "ok",
    "smtp": "ok"
  }
}
```

Valores posibles por check: `ok`, `error`, `unconfigured`, `degraded`.
Estado global: `ok` (200), `degraded` (200) o `error` (503).

`/health` es el diagnóstico completo. Hay otras dos rutas para orquestación:

- `GET /health/ready`: 200 solo si responden la base de datos y Redis; si no, 503. Es el healthcheck de la imagen y lo que espera `deploy.sh`, así que una caída de la Intranet o del SMTP no hace fallar un despliegue, y una de Redis sí.
- `GET /health/live`: 200 mientras el proceso responda, sin comprobar dependencias.

**Importante:** Las tres rutas rechazan peticiones con cabecera `X-Forwarded-For` (devuelven 404). Solo pueden alcanzarse mediante peticiones directas en el VPS, no a través de NGINX. Bloquéalas en NGINX con `deny all` como se muestra en la sección 5c.

### Health check automatizado

Usa un servicio como [Uptime Kuma](https://github.com/louislam/uptime-kuma) (self-hosted) o cualquier monitor externo apuntando al dominio público. Para alertas simples desde el propio VPS:

```bash
# Añadir al crontab
*/5 * * * * \
  curl -sf "http://127.0.0.1:${APP_PORT:-3000}/health" | grep -q '"status":"ok"' \
  || echo "CREUP health check FAILED at $(date)" | mail -s "CREUP Alert" admin@creup.es
```

### Ver logs

```bash
# Logs de la app (JSON estructurado de Nitro)
docker logs -f web-app

# Logs de PostgreSQL
docker logs -f web-postgres

# Logs de Redis
docker logs -f web-redis
```

### Purgar caché pública y de API externa

La web guarda en Redis dos capas de caché: respuestas públicas de Nitro y respuestas de la API externa. Si en la API externa se rellena un campo que antes estaba vacío (foto, nombre, descripción, etc.) y producción sigue mostrando el valor viejo, purga ambas capas:

```bash
# En el VPS
cd /opt/creup-web
docker compose exec app /nodejs/bin/node /app/ops/cache-purge.mjs
```

Para comprobar antes cuántas claves se borrarían:

```bash
docker compose exec app /nodejs/bin/node /app/ops/cache-purge.mjs --dry-run
```

Si solo quieres purgar una capa:

```bash
docker compose exec app /nodejs/bin/node /app/ops/cache-purge.mjs --external-only
docker compose exec app /nodejs/bin/node /app/ops/cache-purge.mjs --nitro-only
```

---

## 12. Actualizar NGINX o Docker tras el despliegue

### Actualizar la config de NGINX

```bash
sudo nano /etc/nginx/sites-available/creup
sudo nginx -t && sudo systemctl reload nginx
```

El reload de NGINX es graceful — las peticiones en vuelo se completan antes de reemplazar los workers.

### Renovación del certificado TLS

Certbot configura un timer de systemd para la renovación automática. Verifica que está activo:

```bash
sudo systemctl status certbot.timer
sudo certbot renew --dry-run
```

### Actualizar imágenes Docker (postgres/redis)

```bash
# En el VPS
cd /opt/creup-web
docker compose pull postgres redis
docker compose up -d postgres redis
```

---

## 13. Resolución de problemas

### La app no arranca — fallo en la validación de config al inicio

La app valida las variables de entorno críticas al arrancar y falla rápido con un error claro si falta alguna:

```bash
docker logs web-app 2>&1 | grep -A 5 "startup"
```

Causas habituales: `NUXT_REDIS_URL`, `APP_SECRET`, `BETTER_AUTH_URL`/`NUXT_SITE_URL`, `NUXT_SMTP_HOST`, `NUXT_EXTERNAL_API_BASE_URL` no definidas o mal formadas. Si la API externa y los assets viven en orígenes distintos, verifica también `NUXT_EXTERNAL_ASSET_BASE_URL` y `NUXT_EXTERNAL_ASSET_PROXY_ALLOWED_ORIGINS`.

### "Too many connections" de PostgreSQL

Aumenta `DATABASE_MAX_CONNECTIONS` en `.env`, pero mantente muy por debajo del `max_connections` de PostgreSQL (por defecto 100). Con una réplica de la app, el valor por defecto de 10 es conservador y suficiente.

### El rate limiting no funciona

El rate limiter requiere Redis y que la IP del cliente se detecte correctamente. La app solo acepta `X-Real-IP` y `X-Forwarded-For` de conexiones que vengan de CIDRs configurados en `NUXT_TRUSTED_PROXY_CIDRS` (por defecto solo loopback). Verifica que:

1. NGINX asigna `X-Real-IP $remote_addr` y `X-Forwarded-For $remote_addr` — asignación, no acumulación.
2. La IP del proceso NGINX está en `NUXT_TRUSTED_PROXY_CIDRS` (por defecto `127.0.0.1/32,::1/128` cubre el caso estándar).

Si NGINX corre en otro host, añade su IP o rango a `NUXT_TRUSTED_PROXY_CIDRS`.

### El login de administración falla (error de redirect OAuth)

Comprueba que:

1. `NUXT_SITE_URL` coincide exactamente con el origen en el navegador (`https://www.creup.es`).
2. La URL de callback `https://www.creup.es/api/auth/callback/google` está en la lista de Authorized redirect URIs de Google.
3. `GOOGLE_CLIENT_ID` y `GOOGLE_CLIENT_SECRET` son correctos.

### Una campaña de newsletter no llega a los suscriptores

El envío de una campaña no es síncrono: la petición del panel encola un trabajo
`newsletter.campaign-send` en la cola BullMQ `newsletter` (prefijo de claves
`creup:web:bullmq`) y un worker del propio contenedor de la app lo procesa. Un fallo puede
estar en la cola o en el SMTP, así que descarta primero la cola:

1. Mira el panel `/admin/estado`: lista los trabajos fallidos recientes de las colas
   `newsletter` y `maintenance`. Si la campaña aparece ahí, el error concreto está en el
   propio trabajo.
2. Comprueba que Redis responde — sin Redis no hay cola y la campaña se queda encolada sin
   procesarse: `curl "http://127.0.0.1:${APP_PORT:-3000}/health"` debe mostrar `redis` en
   `ok`. Para ver si quedan trabajos pendientes:

   ```bash
   docker compose exec redis sh -c 'redis-cli -a "$REDIS_PASSWORD" --scan --pattern "creup:web:bullmq:newsletter:*"'
   ```

3. Si la cola está limpia, el problema es de entrega. El mismo health endpoint debe mostrar
   `smtp` en `ok`.
4. Revisa los logs: `docker logs web-app | grep -i "smtp\|campaign"`.
5. Verifica las variables `NUXT_SMTP_*`. Puedes testear con:

```bash
# La imagen es distroless: sin shell, con Node en /nodejs/bin/node y nodemailer solo en el
# node_modules que Nitro copia a .output/server.
docker compose exec app /nodejs/bin/node -e "
  const nodemailer = require('/app/.output/server/node_modules/nodemailer');
  const t = nodemailer.createTransport({
    host: process.env.NUXT_SMTP_HOST,
    port: Number(process.env.NUXT_SMTP_PORT),
    secure: process.env.NUXT_SMTP_SECURE === 'true',
    auth: { user: process.env.NUXT_SMTP_USER, pass: process.env.NUXT_SMTP_PASS },
  });
  t.verify().then(() => console.log('SMTP OK')).catch(e => console.error(e));
"
```

### Los uploads no persisten entre despliegues

Verifica que los bind mounts están correctamente definidos en `.env`:

```env
APP_PUBLIC_UPLOADS_DIR=./data/public-uploads
APP_ADMIN_ASSETS_DIR=./data/admin-assets
```

Y que estos directorios existen en el host con el propietario correcto (UID 1000, el usuario no-root de la imagen distroless):

```bash
ls -la /opt/creup-web/data/
# Debe mostrar directorios con permisos de escritura, propietario UID 1000
sudo chown -R 1000:1000 /opt/creup-web/data/
```

Comprueba también que el contenedor tiene montadas **todas** las carpetas de subida, en particular
las de Actividad e informes de áreas, que un Compose antiguo puede no incluir:

```bash
docker compose ps -q app | xargs docker inspect -f '{{range .Mounts}}{{.Destination}}{{println}}{{end}}'
```

Si falta alguna, lo que se sube ahí vive solo dentro del contenedor. Antes de añadir el montaje,
copia los ficheros fuera como se explica en [3a](#3a-crear-el-directorio-del-proyecto-en-el-vps).

### La migración de base de datos falla durante el despliegue

Las migraciones adquieren un advisory lock de PostgreSQL — solo una ejecución avanza a la vez. Si una ejecución anterior quedó a medias:

```bash
# Comprobar locks atascados (en el VPS)
docker compose exec postgres psql -U creup -d creup \
  -c "SELECT pid, granted, classid, objid FROM pg_locks WHERE locktype = 'advisory';"

# Si es necesario, terminar la sesión atascada
docker compose exec postgres psql -U creup -d creup \
  -c "SELECT pg_terminate_backend(<pid>);"
```

Después vuelve a ejecutar el despliegue.

Si falla una migración, el despliegue se detiene antes de recrear la app: todas las migraciones
pendientes se aplican en una sola transacción, así que la base de datos vuelve a como estaba y
sigue corriendo la imagen anterior.

### La migración 0015 aborta con `newsletters were delivered`

La 0015 elimina las tablas de la newsletter en PDF (`newsletters`, `newsletter_deliveries`). Antes
de borrar comprueba que ninguna edición se llegó a enviar, y si encuentra algo se detiene: un envío
real tendría que convertirse, no tirarse. Mira qué ha encontrado:

```sql
SELECT n.month_key, n.sent_at, d.status, count(d.id)
  FROM newsletters n LEFT JOIN newsletter_deliveries d ON d.newsletter_id = n.id
 WHERE n.sent_at IS NOT NULL OR d.id IS NOT NULL
 GROUP BY 1, 2, 3;
```

Si solo aparecen envíos de prueba (a direcciones propias), haz una copia de la base de datos y
límpialos; las tablas desaparecen justo después de todos modos:

```sql
BEGIN;
DELETE FROM newsletter_deliveries;
UPDATE newsletters SET sent_at = NULL WHERE sent_at IS NOT NULL;
COMMIT;
```

Si hay envíos reales, no lo fuerces. El seed de contenido ya registra las ediciones migradas como
campañas enviadas, pero las entregas por suscriptor se perderían.

Tras esta migración ya no se usan las carpetas `prensa/newsletter/{portadas,documentos,imagenes-por-defecto}`:
si un Compose antiguo las monta, quita esos montajes.
