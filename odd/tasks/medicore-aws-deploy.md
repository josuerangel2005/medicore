# MediCore AWS deploy
Objective: deploy MediCore on a NEW EC2 following the AgendaPro pattern. Branch: feat/aws-deploy. Delivery: ask-on-risk. Tests: `npm test` (node --test).

## Specs
- S1: "Desplegar MediCore en AWS ... de la misma forma" que AgendaPro (`/home/josue/Documentos/Universidad/softwareII/proyecto`): EC2 ARM64 via CloudFormation template, Docker Compose prod (app + PostgreSQL + Caddy), image published to GHCR by GitHub Actions after CI, VM auto-deploy timer with health check, smoke test and rollback.
- S2: Destination: "EC2 nueva, tú inicias sesión" — the user logs in to AWS themselves (`aws configure` / `aws sso login`); only that session is used. No other credentials (e.g. agendapro-deployer CSV) may be used.
- S3 (assumption): MediCore serves its frontend from the backend container, so no Vercel.
- S4: "añada al plan el flujo de CI/CD". Flow (same as AgendaPro): CI (`.github/workflows/ci.yml`) runs `npm ci` + `npm test` on every PR and push to `main` → on CI success for a push to `main`, CD (`.github/workflows/deploy.yml`) builds the linux/arm64 image and pushes it to GHCR (`ghcr.io/josuerangel2005/medicore/app`, tags: commit SHA + `latest`) → the VM timer `medicore-auto-deploy` polls GHCR every 5 minutes, pulls the new image, checks health, runs the smoke test and rolls back to the previous image on failure. GitHub setup: `production` environment, GHCR package readable by the VM.
- S5: "todo deb ser en la capa gratuita de AWS". Only Free plan eligible resources (instance types limited to the AgendaPro allowlist: t3.micro, t3.small, t4g.micro, t4g.small, c7i-flex.large, m7i-flex.large; default t4g.small); EBS within free allowance; no NAT gateway, load balancer, RDS or other paid services. Before T2: confirm account is on Free plan (Billing), create Zero spend budget with Free Tier alerts. GHCR and GitHub Actions are free for the public repo.

## Tasks
- T1 [S1,S3] Deploy artifacts (deploy/ dir, CI + deploy workflows, README section) — delegated (opencode, user request: orchestrator role) — done, commit bd71c0f (parent removed IAM/SSM role: deployer has no IAM perms)
- T2 [S1,S2] Provision EC2 with user's session, configure secrets, first deploy — inline — stack medicore-free-tier created (i-02c5e63a6e387af89, EIP 3.141.249.66, SshCidr 45.81.105.0/24 because ISP rotates egress), VM bootstrapped, secrets generated on VM; first app start waits for GHCR image (T4)
- T3 [S1] Smoke test public URL — pending
- T4 [S4] CI/CD: workflows written in T1; then configure GitHub (production environment, GHCR package visibility/VM pull token), open PR `feat/aws-deploy` → CI green → merge (user decision) → verify CD pushes image and VM auto-deploys it — inline — pending (after T2)

## Log
- L1 (2026-12-08): "si por favor" (to: "¿Quieres que despliegue MediCore de la misma forma en AWS?"); destination answer: "EC2 nueva, tú inicias sesión".
- L2 (2026-12-08): "añada al plan el flujo de CI/CD" → added S4/T4.
- L3 (2026-12-08): "y algo importante todo deb ser en la capa gratuita de AWS" → added S5; T2 now gated on Free plan confirmation + Zero spend budget.
- L4 (2026-12-08): user: "si estoy Free Tier". Evidence: `describe-instance-types --filters free-tier-eligible=true` lists t4g.small (arm64), c7i-flex.large, m7i-flex.large → Free plan set. Account us-east-2 has no instances/stacks. T2 unblocked once T1 artifacts are reviewed.
- L5 (2026-12-08): T1 done (bd71c0f). T2 infra up. Next: push branch + PR + merge to main (user decision) so CD publishes the image; then `deploy.sh sha-<commit>`.
- L6 (2026-12-08): user authorized push/PR/merge and copying SMTP/Cloudinary creds. CI fixed (node --test glob for Node 22). PR #1 merged (ac53e6e); CD published ghcr image sha-ac53e6e (public pull OK); first deploy healthy at https://3-141-249-66.sslip.io. Creds copy blocked by local .env read permission → user runs scratchpad push-creds.sh.
