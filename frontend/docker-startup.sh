#!/bin/sh

# SvelteKit's server load safely serializes only the whitelisted public runtime settings.
export ORIGIN="$EXTERNAL_FRONTEND_URL"

exec node build
