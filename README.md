# MediCore HIS — Full-Stack (Frontend + Backend + PostgreSQL)

Sistema de gestión hospitalaria con interfaz web, API REST en **Node.js + Express** y base de datos relacional **PostgreSQL**.

---

## Estructura del proyecto

```text
medicore-his/
├── frontend/
│   ├── index.html          # Vistas y estilos originales del dashboard
│   └── app.js              # Cliente conectado a /api/v1 con JWT
├── backend/
│   ├── package.json
│   └── src/
│       ├── db.js           # Pool de conexiones PostgreSQL
│       └── server.js       # API REST, autenticación JWT, validaciones y auditoría
├── database/
│   ├── 01_schema.sql       # Tablas e índices de PostgreSQL
│   └── 02_seed.sql         # Datos iniciales de ejemplo
├── Dockerfile              # Imagen de producción del servidor
├── docker-compose.yml      # Orquestación de App + PostgreSQL
├── .env.example            # Variables de entorno de ejemplo
└── README.md
```

---

## Despliegue rápido con Docker (recomendado)

1. Copia el archivo de variables de entorno:
   ```bash
   cp .env.example .env
   ```
   > **Producción:** define `JWT_SECRET` (mínimo 32 caracteres), `POSTGRES_PASSWORD` y `ADMIN_PASS` (mínimo 12). El servidor se niega a arrancar con los valores de ejemplo.

2. Levanta los contenedores:
   ```bash
   docker compose up -d --build
   ```

3. Abre en tu navegador:
   - **URL:** `http://localhost:3000`
   - **Usuario:** `admin` (o el definido en `ADMIN_USER`)
   - **Contraseña:** `MediCore2026` (o la definida en `ADMIN_PASS`)

PostgreSQL ejecutará automáticamente `database/01_schema.sql` y `database/02_seed.sql` en el primer arranque y persistirá los cambios en el volumen `medicore_pgdata`.

En producción el contenedor arranca con `NODE_ENV=production`, por lo que **`JWT_SECRET` es obligatorio y debe ser seguro** (mínimo 32 caracteres, distinto de los valores de ejemplo); lo mismo aplica a `ADMIN_PASS` (mínimo 12). Si no se cumplen estas reglas, el servidor se detiene con un error explicativo en lugar de usar credenciales por defecto.

### Variables de entorno disponibles

| Variable | Obligatoria | Descripción |
| :--- | :--- | :--- |
| `POSTGRES_DB` / `POSTGRES_USER` / `POSTGRES_PASSWORD` | Sí | Credenciales de PostgreSQL. |
| `DATABASE_URL` | Sí | Cadena de conexión usada por el backend. |
| `JWT_SECRET` | Sí en producción | Secreto HMAC para firmar los tokens (mínimo 32 caracteres; no se aceptan los de ejemplo). |
| `ADMIN_USER` / `ADMIN_PASS` | No | Credenciales del administrador inicial (`ADMIN_PASS` mínimo 12 en producción). |
| `CORS_ORIGIN` | No | Lista separada por comas de orígenes permitidos (por ejemplo `https://app.ejemplo.com`). Si se omite, no se habilita CORS y solo se permite el mismo origen. |
| `CLOUDINARY_URL` | No | Credenciales de Cloudinary en formato `cloudinary://API_KEY:API_SECRET@CLOUD_NAME`. El secreto queda solo en el backend. |
| `CLOUDINARY_FOLDER` | No | Carpeta raíz de los assets; por defecto `medicore`. |
| `SMTP_HOST` / `SMTP_PORT` | No | Servidor SMTP; por defecto `smtp.gmail.com:587`. |
| `SMTP_SECURE` / `SMTP_REQUIRE_TLS` | No | `false` y `true` para STARTTLS en el puerto 587. |
| `SMTP_USER` | No | Cuenta remitente completa. Sin usuario y contraseña no se envía correo. |
| `SMTP_APP_PASSWORD` | No | Contraseña de aplicación de la cuenta; nunca la contraseña normal. |
| `SMTP_FROM` / `SMTP_FROM_NAME` | No | Remitente y nombre visible. Si `SMTP_FROM` está vacío se usa `SMTP_USER`. |
| `APP_PUBLIC_URL` | No | URL pública para los enlaces de verificación y recuperación; por defecto `http://localhost:3000`. |
| `ADMIN_EMAIL` | No | Correo inicial del administrador, marcado como verificado. |
| `ALLOW_RESET_DEMO` | No | `false` deshabilita por completo `POST /api/v1/system/reset-demo`. |

### Correo SMTP (contraseña de aplicación)

La cuenta remitente se configura solo por entorno. Para Gmail:

1. Activa la verificación en dos pasos en la cuenta de Google.
2. Crea una **App Password** en Seguridad > Contraseñas de aplicaciones.
3. Usa esa contraseña de 16 caracteres en `SMTP_APP_PASSWORD`; no la contraseña normal.
4. Deja `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=587`, `SMTP_SECURE=false` y `SMTP_REQUIRE_TLS=true`.
5. `SMTP_USER` debe ser la cuenta completa y `SMTP_FROM` el mismo buzón o un alias permitido.

Sin `SMTP_USER` y `SMTP_APP_PASSWORD` no se envía correo: las rutas de verificación/recuperación no entregan enlaces y las subidas de correo responden `503`. La contraseña nunca se expone al frontend ni se imprime en logs. STARTTLS es obligatorio y los tiempos de conexión/lectura están limitados.

Para desarrollo local sin una cuenta real: `docker compose -f docker-compose.yml -f docker-compose.mail.yml up -d --build`. Mailpit queda en `http://localhost:8025` y recibe todos los correos; no usa credenciales reales.

Las cuentas nuevas con correo quedan pendientes de verificación cuando SMTP está configurado: el login responde `403 EMAIL_NOT_VERIFIED` hasta abrir el enlace, que vence en 24 horas. Sin SMTP, la cuenta se marca verificada para no bloquear el acceso. La recuperación de contraseña usa un enlace de una sola vez que vence en 1 hora.

### Cloudinary (imágenes y PDFs)

Con `CLOUDINARY_URL` configurado, las fotos de usuarios, médicos y el logo del hospital se suben a Cloudinary. Los PDFs de factura se guardan como `raw` con entrega `authenticated` y se descargan a través del backend, nunca con una URL pública.

- Carpetas: `medicore/users/avatars`, `medicore/doctors/photos`, `medicore/hospital/logo` y `medicore/invoices`.
- Sin credenciales, las rutas de subida de imagen responden `503`; los PDFs siguen generándose al vuelo.
- El secreto de Cloudinary nunca se expone al frontend ni se escribe en el repositorio.

---

## Despliegue en AWS (EC2 + Docker Compose + GHCR)

Esta ruta reproduce el patrón de AgendaPro: una **EC2 ARM64** creada con CloudFormation, **Docker Compose** (app + PostgreSQL + Caddy), imagen publicada en **GHCR** por GitHub Actions y un **timer en la VM** que despliega automáticamente con health check, smoke test y rollback.

> **Capa gratuita:** usa solo recursos elegibles del plan Free. Antes de crear nada, confirma que la cuenta está en **Free plan** y crea un **Zero spend budget** en AWS Budgets. La plantilla no crea NAT gateway, load balancer ni RDS.

### 1. Sesión de AWS y llave SSH

Usa tu propia sesión (no compartas credenciales de otros proyectos):

```bash
aws configure            # o: aws sso login --profile tu-perfil
export AWS_PROFILE=tu-perfil   # solo si usas perfil
aws sts get-caller-identity
```

Crea un key pair en la región elegida (ejemplo `us-east-2`) y descarga la llave `.pem`:

```bash
aws ec2 create-key-pair --key-name medicore --query KeyMaterial --output text > medicore.pem
chmod 400 medicore.pem
```

### 2. Crear la infraestructura

Obtén la AMI ARM64 más reciente de Ubuntu 24.04:

```bash
AMI_ID=$(aws ec2 describe-images --owners 099720109477 \
  --filters \
    'Name=name,Values=ubuntu/images/hvm-ssd-gp3/ubuntu-noble-24.04-arm64-server-*' \
    'Name=architecture,Values=arm64' \
    'Name=state,Values=available' \
  --query 'sort_by(Images,&CreationDate)[-1].ImageId' --output text)
```

Crea el stack con tu IP en `SshCidr` (`/32`):

```bash
MY_IP=$(curl -s https://checkip.amazonaws.com)

aws cloudformation deploy \
  --region us-east-2 \
  --stack-name medicore-free-tier \
  --template-file deploy/aws/medicore-free-tier.yaml \
  --parameter-overrides \
    KeyPairName=medicore \
    SshCidr=${MY_IP}/32 \
    ImageId=${AMI_ID} \
    InstanceType=t4g.small
```

Consulta la IP pública y el comando SSH:

```bash
aws cloudformation describe-stacks --region us-east-2 --stack-name medicore-free-tier \
  --query 'Stacks[0].Outputs' --output table
```

### 3. Preparar la VM

Copia los archivos de despliegue y el esquema/seed de la base de datos:

```bash
IP=<IP_PUBLICA>
ssh -i medicore.pem ubuntu@${IP} 'mkdir -p /tmp/medicore'
rsync -av --exclude '.git' deploy database ubuntu@${IP}:/tmp/medicore/
ssh -i medicore.pem ubuntu@${IP} '\
  sudo mkdir -p /opt/medicore && \
  sudo cp -a /tmp/medicore/deploy/. /opt/medicore/ && \
  sudo cp -a /tmp/medicore/database /opt/medicore/database && \
  sudo /opt/medicore/bootstrap-vm.sh'
```

`bootstrap-vm.sh` instala Docker, crea el swap, configura el firewall y habilita los timers `medicore-auto-deploy` y `medicore-backup`.

### 4. Configurar secretos

Edita los tres archivos en `/opt/medicore` (nunca los subas al repositorio):

- `db.env`: `POSTGRES_PASSWORD` con una contraseña larga y segura.
- `app.env`: `JWT_SECRET` (≥32 caracteres), `ADMIN_PASS` (≥12), `ADMIN_EMAIL`, `APP_PUBLIC_URL`, `CORS_ORIGIN` y, si aplica, SMTP y Cloudinary.
- `.env`: `APP_TAG` con el tag inicial, `APP_DOMAIN` y `SMOKE_API_URL` / `SMOKE_FRONT_URL` (ambos con la URL base, p. ej. `https://<IP-con-guiones>.sslip.io`, sin `/api/v1`: la prueba de humo agrega las rutas).

`APP_DOMAIN` puede ser un dominio real con DNS `A` apuntando al Elastic IP o un nombre gratuito tipo `<IP-con-guiones>.sslip.io`; Caddy obtiene el certificado automáticamente.

```bash
sudo nano /opt/medicore/db.env
sudo nano /opt/medicore/app.env
sudo nano /opt/medicore/.env
```

El paquete GHCR debe ser legible por la VM. Si es privado, autentica Docker como root con un token con permiso `read:packages`:

```bash
sudo docker login ghcr.io -u josuerangel2005
```

### 5. Primer despliegue y CI/CD

El flujo es: **push a `main` → CI (`npm ci` + `npm test`) → Deploy (build ARM64 y push a GHCR) → timer de la VM cada 5 minutos → pull, health check, smoke test y rollback automático si falla**.

Cuando el workflow `Deploy` publique la primera imagen, despliega manualmente el tag `sha-<7 caracteres>`:

```bash
sudo /opt/medicore/deploy.sh sha-<commit>
```

Verifica logs y estado:

```bash
sudo journalctl -u medicore-auto-deploy -n 100 --no-pager
sudo journalctl -u medicore-backup -n 50 --no-pager
```

- Rollback manual: `sudo /opt/medicore/deploy.sh --rollback`.
- Backups diarios: `medicore-backup.timer` (retención 7 días en `/opt/medicore/backups`).
- Si un tag falla y el timer lo omite, borra `/opt/medicore/state/failed_tag` para reintentar.
- En GitHub, el job de despliegue usa el environment `production`; el paquete debe permitir lectura a la VM (público o `docker login`).

Para eliminar la infraestructura (haz un backup antes, porque se pierde el volumen de PostgreSQL):

```bash
aws cloudformation delete-stack --region us-east-2 --stack-name medicore-free-tier
aws cloudformation wait stack-delete-complete --region us-east-2 --stack-name medicore-free-tier
```

---

## Ejecución local sin Docker

1. Crea una base de datos en PostgreSQL (`medicore_his`) y ejecuta en orden:
   ```bash
   psql -U medicore -d medicore_his -f database/01_schema.sql
   psql -U medicore -d medicore_his -f database/02_seed.sql
   ```

2. Configura `.env` en `backend/.env` (basado en `.env.example`) e instala dependencias:
   ```bash
   cd backend
   npm install
   npm start
   ```

---

## Endpoints principales de la API (`/api/v1`)

| Método | Ruta | Descripción |
| :--- | :--- | :--- |
| `POST` | `/api/v1/auth/login` | Autenticación con `bcrypt` y emisión de token JWT |
| `GET` | `/api/v1/auth/me` | Verifica sesión activa |
| `POST` | `/api/v1/auth/logout` | Cierra sesión y revoca el token emitido (incrementa `token_version`) |
| `GET` | `/api/v1/users` | Lista cuentas administrativas (solo `ADMIN`; nunca expone hashes) |
| `POST` | `/api/v1/users` | Crea una cuenta administrativa con nombre, usuario, contraseña y avatar opcional (solo `ADMIN`) |
| `GET` | `/api/v1/patients` | Lista pacientes |
| `POST` | `/api/v1/patients` | Registra ingreso o paciente |
| `PUT` | `/api/v1/patients/:id` | Edita datos clínicos y médico asignado |
| `PATCH` | `/api/v1/patients/:id` | Cambia estado clínico o tipo de ingreso |
| `DELETE` | `/api/v1/patients/:id` | Elimina paciente |
| `GET` | `/api/v1/doctors` | Lista personal médico |
| `POST` | `/api/v1/doctors` | Añade médico |
| `PUT` | `/api/v1/doctors/:id` | Edita datos del médico |
| `PATCH` | `/api/v1/doctors/:id` | Cambia estado operativo del médico |
| `DELETE` | `/api/v1/doctors/:id` | Elimina médico y deja pacientes activos sin asignación |
| `GET` | `/api/v1/inventory` | Lista inventario de farmacia |
| `POST` | `/api/v1/inventory` | Añade medicamento |
| `PUT` | `/api/v1/inventory/:id` | Edita medicamento |
| `PATCH` | `/api/v1/inventory/:id` | Actualiza stock |
| `POST` | `/api/v1/inventory/:id/restock` | Repone stock al máximo |
| `DELETE` | `/api/v1/inventory/:id` | Elimina medicamento |
| `GET` | `/api/v1/finance/summary` | Resumen del mes: ingresos, gastos, margen y facturas pendientes |
| `GET` | `/api/v1/finance/trend?months=12` | Ingresos y gastos por mes (de 3 a 24 meses) |
| `GET` | `/api/v1/finance/breakdown` | Gasto del mes en curso por categoría |
| `GET` | `/api/v1/finance/invoices` | Lista facturas; acepta `status` y `q` |
| `POST` | `/api/v1/finance/invoices` | Emite una factura a un paciente registrado (`patientId`) |
| `GET` | `/api/v1/finance/invoices/:id/pdf` | Entrega el PDF; si Cloudinary está configurado lo almacena como asset privado |
| `PATCH` | `/api/v1/finance/invoices/:id` | Marca una factura como pagada o pendiente |
| `DELETE` | `/api/v1/finance/invoices/:id` | Elimina una factura |
| `GET` | `/api/v1/finance/expenses` | Lista gastos operativos recientes |
| `POST` | `/api/v1/finance/expenses` | Registra un gasto operativo |
| `DELETE` | `/api/v1/finance/expenses/:id` | Elimina un gasto operativo |
| `PUT` | `/api/v1/users/me/avatar` | Sube la foto del usuario actual a Cloudinary (multipart `avatar`) |
| `DELETE` | `/api/v1/users/me/avatar` | Elimina la foto del usuario actual |
| `PUT` | `/api/v1/users/:id/avatar` | Sube la foto de una cuenta (solo `ADMIN`) |
| `DELETE` | `/api/v1/users/:id/avatar` | Elimina la foto de una cuenta (solo `ADMIN`) |
| `POST` | `/api/v1/users/:id/verify-email/resend` | Reenvía la verificación de una cuenta (solo `ADMIN`) |
| `POST` | `/api/v1/auth/verify-email` | Verifica un correo con el token del enlace |
| `POST` | `/api/v1/auth/verify-email/resend` | Reenvía un enlace de verificación por correo |
| `POST` | `/api/v1/auth/password/forgot` | Solicita un enlace de recuperación; responde siempre `202` |
| `POST` | `/api/v1/auth/password/reset` | Cambia la contraseña con el token del enlace |
| `GET` | `/api/v1/system/mail` | Indica si SMTP está configurado (solo `ADMIN`) |
| `POST` | `/api/v1/system/test-email` | Envía un correo de prueba (solo `ADMIN`) |
| `POST` | `/api/v1/finance/invoices/:id/email` | Envía la factura al correo del paciente |
| `PUT` | `/api/v1/doctors/:id/photo` | Sube la foto del médico a Cloudinary (multipart `photo`) |
| `DELETE` | `/api/v1/doctors/:id/photo` | Elimina la foto del médico |
| `GET` | `/api/v1/public/branding` | Devuelve el logo público configurado del hospital |
| `PUT` | `/api/v1/settings/logo` | Sube el logo del hospital (multipart `logo`, solo `ADMIN`) |
| `DELETE` | `/api/v1/settings/logo` | Restablece el logo por defecto (solo `ADMIN`) |
| `GET` | `/api/v1/audit-logs` | Consulta eventos de auditoría con IP real |
| `POST` | `/api/v1/system/reset-demo` | Restablece datos de ejemplo (solo rol `ADMIN`; se puede deshabilitar con `ALLOW_RESET_DEMO=false`) |

---

## Endurecimiento en producción (Fase 1.5)

- El backend no arranca en producción si `JWT_SECRET` es el de ejemplo o tiene menos de 32 caracteres, ni si `ADMIN_PASS` es el de ejemplo o tiene menos de 12.
- Los JWT usan `HS256` con `issuer`/`audience` y `jti`. `POST /api/v1/auth/logout` incrementa `token_version` y revoca de inmediato ese token (y los emitidos antes).
- Tras 5 intentos fallidos la cuenta se bloquea 15 minutos, además del límite de 20 intentos/15 min por IP.
- `ensureAdminUser` solo reescribe la contraseña del admin si `ADMIN_PASS` cambió; al cambiarla se revocan las sesiones previas.
- El backend crea de forma idempotente las columnas de seguridad y medios (`token_version`, `failed_attempts`, `locked_until`, `avatar_data`, `avatar_url`, `avatar_public_id`, `photo_url`, `photo_public_id`, `cloudinary_public_id`, `pdf_uploaded_at`) al arrancar, sin romper volúmenes existentes.
- Las cuentas nuevas solo las crea un `ADMIN` autenticado desde el panel de administración; usan contraseña de 12–72 caracteres, rol `ADMIN` y avatar opcional recortado a 512×512. `reset-demo` no elimina cuentas.
- El contenedor `app` se publica solo en loopback (`127.0.0.1:${PORT}`). El único acceso público debe ser Caddy en 80/443: no abras 3000 ni 5432 en el Security Group.

### HTTPS con dominio

1. Crea un registro DNS `A` apuntando al Elastic IP.
2. Cambia `Caddyfile` por:
   ```caddyfile
   tudominio.com {
       reverse_proxy app:3000
   }
   ```
3. Ejecuta `sudo docker compose up -d`; Caddy obtiene el certificado automáticamente.

Mientras no haya dominio, el sitio funciona por HTTP y las credenciales viajan sin cifrar: no lo uses con datos reales.

### Backups

```bash
./scripts/backup.sh
```

Genera un `pg_dump` comprimido en `./backups` y elimina los mayores a 7 días (`KEEP_DAYS`). Cron diario sugerido en el servidor:

```cron
0 2 * * * cd /home/ubuntu/medicore && ./scripts/backup.sh >> /var/log/medicore-backup.log 2>&1
```

### SSH

Restringe la regla del puerto 22 del Security Group a tu IP ("Mi IP"), nunca a `0.0.0.0/0`.
