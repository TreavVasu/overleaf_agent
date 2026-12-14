# Deploy to Google Cloud

The `Dockerfile` builds one image that runs the whole app: every Overleaf
service, the embedded databases, a prebuilt editor and TeX. It serves on
port 3808 and keeps all data in `/data`.

Backups go to Firebase Storage (a Cloud Storage bucket). A server whose
`/data` is empty restores the newest backup when it starts. So a restart,
a new VM or a fresh Cloud Run instance comes back with every account,
project, context and API key.

> **Trusted users only.** LaTeX runs without a sandbox, just as it does
> locally. Give accounts only to people you trust with the server.

## 1. Build the image

You need a Google Cloud project with billing, plus the `gcloud` CLI. Pick a
region, then create a repository for images once:

```sh
gcloud config set project PROJECT_ID
gcloud services enable run.googleapis.com artifactregistry.googleapis.com \
  cloudbuild.googleapis.com secretmanager.googleapis.com
gcloud artifacts repositories create overleaf --repository-format=docker \
  --location=REGION
```

Build in the cloud. The editor build needs about 6 GB of memory, so use a
larger build machine:

```sh
gcloud builds submit --machine-type=e2-highcpu-8 --timeout=60m \
  --tag REGION-docker.pkg.dev/PROJECT_ID/overleaf/overleaf-agent
```

Or build with Docker and push the image:

```sh
docker build --platform linux/amd64 \
  -t REGION-docker.pkg.dev/PROJECT_ID/overleaf/overleaf-agent .
gcloud auth configure-docker REGION-docker.pkg.dev
docker push REGION-docker.pkg.dev/PROJECT_ID/overleaf/overleaf-agent
```

`Dockerfile.dockerignore` and `.gcloudignore` keep local data, `.env`
files and macOS builds out of the image.

## 2. Set up Firebase Storage backups

1. In the Firebase console, add Firebase to the same Google Cloud project
   and open **Storage → Get started**. The bucket name looks like
   `PROJECT_ID.firebasestorage.app`.
2. Keep the default Storage security rules, which deny all access. The
   server uses its Google service account, which those rules don't cover,
   so no browser can read the backups.
3. Allow the server's service account to read and write the bucket. On
   Compute Engine and Cloud Run this is the default compute service
   account, unless you chose another one:

   ```sh
   gcloud storage buckets add-iam-policy-binding \
     gs://PROJECT_ID.firebasestorage.app \
     --member=serviceAccount:PROJECT_NUMBER-compute@developer.gserviceaccount.com \
     --role=roles/storage.objectAdmin
   ```

4. Create the backup encryption key and keep it in Secret Manager:

   ```sh
   openssl rand -base64 32 | tr -d '\n' | \
     gcloud secrets create overleaf-backup-key --data-file=-
   gcloud secrets add-iam-policy-binding overleaf-backup-key \
     --member=serviceAccount:PROJECT_NUMBER-compute@developer.gserviceaccount.com \
     --role=roles/secretmanager.secretAccessor
   ```

   Backups can only be decrypted with this key. **Keep a copy of the key
   somewhere safe. If you lose it, the backups can't be recovered.**

### Settings

| Variable | Meaning |
| --- | --- |
| `OVERLEAF_SITE_URL` | The address people open, such as `https://overleaf-agent-abc-uc.a.run.app`. Required, because sign-in cookies and the editor's live connection check it. |
| `OVERLEAF_SETUP_TOKEN` | A secret that protects first-time setup. Open `/launchpad?token=…` to create the administrator. Without it, the first visitor could become the administrator. |
| `FIREBASE_STORAGE_BUCKET` | The bucket name. Turns backups on. |
| `OVERLEAF_BACKUP_KEY` | The encryption key, at least 16 characters. |
| `OVERLEAF_BACKUP_INTERVAL_MINUTES` | Minutes between backups while running. Default 15; 0 means only at shutdown. If nothing changed, nothing is uploaded. |
| `OVERLEAF_BACKUP_KEEP` | How many backups to keep. Default 48. |
| `OVERLEAF_BACKUP_PREFIX` | Folder in the bucket. Default `overleaf`, so backups are saved as `overleaf/backups/…`. |
| `OVERLEAF_RESTORE` | `auto` (default) restores the newest backup into an empty `/data`. `never` turns that off. |

## 3a. Run on Compute Engine (recommended)

A VM with a persistent disk keeps `/data` across restarts. Backups protect
against losing the VM or the disk.

```sh
gcloud compute instances create-with-container overleaf \
  --zone=ZONE --machine-type=e2-standard-4 --boot-disk-size=40GB \
  --scopes=cloud-platform --tags=http-server \
  --container-image=REGION-docker.pkg.dev/PROJECT_ID/overleaf/overleaf-agent \
  --container-mount-host-path=host-path=/var/overleaf,mount-path=/data,mode=rw \
  --container-env=OVERLEAF_SITE_URL=http://EXTERNAL_IP:3808,FIREBASE_STORAGE_BUCKET=PROJECT_ID.firebasestorage.app,OVERLEAF_SETUP_TOKEN=CHOOSE_ONE,OVERLEAF_BACKUP_KEY=THE_KEY
gcloud compute firewall-rules create overleaf-3808 --allow=tcp:3808 \
  --target-tags=http-server
```

The container runs as user 1000. If it can't write to `/data`, run
`sudo chown 1000:1000 /var/overleaf` on the VM once.

To get HTTPS on a VM, put an HTTPS load balancer or a reverse proxy such as
Caddy in front, and set `OVERLEAF_SITE_URL` to the `https://` address.
`create-with-container` stores env values in the VM metadata. For the
backup key, prefer a startup script that reads it from Secret Manager.

To stop the server cleanly, give it time to save and take the final
backup: `docker stop -t 120 CONTAINER`.

## 3b. Run on Cloud Run

Cloud Run gives you HTTPS and a URL with no VM to manage. Its disk lives
in memory, so the data only lasts until the instance stops. Backups and
automatic restore are what keep it.

```sh
gcloud run deploy overleaf-agent \
  --image=REGION-docker.pkg.dev/PROJECT_ID/overleaf/overleaf-agent \
  --region=REGION --port=3808 --cpu=4 --memory=8Gi \
  --min-instances=1 --max-instances=1 --no-cpu-throttling \
  --session-affinity --timeout=3600 --allow-unauthenticated \
  --set-env-vars=FIREBASE_STORAGE_BUCKET=PROJECT_ID.firebasestorage.app,OVERLEAF_BACKUP_INTERVAL_MINUTES=5,OVERLEAF_SETUP_TOKEN=CHOOSE_ONE \
  --set-secrets=OVERLEAF_BACKUP_KEY=overleaf-backup-key:latest
```

Then set the address it printed:

```sh
gcloud run services update overleaf-agent --region=REGION \
  --update-env-vars=OVERLEAF_SITE_URL=https://THE-SERVICE-URL
```

On Cloud Run, keep these settings:

- Exactly one instance (`--min-instances=1 --max-instances=1`). Every
  service and database runs inside the one container, so a second instance
  would be a separate, empty copy.
- A short backup interval. Cloud Run allows only about 10 seconds after it
  asks the container to stop, which may cut off the final backup. Up to
  `OVERLEAF_BACKUP_INTERVAL_MINUTES` of work can be lost.
- Startup takes a few minutes while the services start and the backup is
  restored.

## Backups by hand

These commands work locally too. Off Google Cloud, set
`GOOGLE_APPLICATION_CREDENTIALS` to a service-account key file kept outside
the repository. Use the same `FIREBASE_STORAGE_BUCKET` and
`OVERLEAF_BACKUP_KEY`.

```sh
npm run local:backup -- list
npm run local:backup -- backup              # while Overleaf is stopped
npm run local:backup -- restore             # into an empty data folder
npm run local:backup -- restore NAME        # a particular backup
npm run local:backup -- restore --replace   # moves the current data aside first
```

To move your laptop's data to the cloud: stop Overleaf, run `backup`, then
start the cloud server with an empty `/data`.

### What a backup holds

- Every account, project, document, comment and chat message.
- `users.sqlite`, which holds logins, contexts, API keys and saved models.
- `state.sqlite`, which holds the instance secret that decrypts the API
  keys and sessions, plus unsaved edits.
- Project history and files (`history/`, `archives/`, `templates/`).

Compiled PDFs and caches are left out, because they're rebuilt on the next
compile.

The final backup at shutdown is taken after every service has stopped, so
it's fully consistent. A periodic backup taken while people are editing
copies each collection in turn. An edit made during those seconds can
appear in one place and not yet in another. Normal use recovers from this.

## Try the image locally

```sh
docker build -t overleaf-agent .
docker run --rm -p 3808:3808 -v overleaf-data:/data --stop-timeout 120 \
  -e OVERLEAF_SITE_URL=http://localhost:3808 overleaf-agent
```

Open http://localhost:3808/launchpad.
