#!/usr/bin/env bash

set -euo pipefail

repository_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"

docker build \
  --build-arg NODE_ENV=production \
  -t kjg-nikolaus-backend:latest \
  -f "$repository_root/backend/Dockerfile.prod" "$repository_root"
  # --build-arg STRAPI_URL=https://api.example.com \ # Uncomment to set the Strapi Server URL
