FROM node:22.23.5-alpine
# Installing libvips-dev for sharp Compatibility
RUN apk update && apk add --no-cache build-base gcc autoconf automake zlib-dev libpng-dev nasm bash vips-dev git
ARG NODE_ENV=development
ENV NODE_ENV=${NODE_ENV}
ENV PNPM_CONFIG_VERIFY_DEPS_BEFORE_RUN=error \
    pnpm_config_verify_deps_before_run=error

WORKDIR /opt/app
COPY backend/package.json backend/pnpm-lock.yaml backend/pnpm-workspace.yaml ./
COPY shared/booking-completion /opt/shared/booking-completion
# renovate: datasource=npm depName=node-gyp
ARG NODE_GYP_VERSION=11.5.0
# renovate: datasource=npm depName=pnpm
ARG PNPM_VERSION=12.23.0
RUN npm install -g node-gyp@"${NODE_GYP_VERSION}" pnpm@"${PNPM_VERSION}" && pnpm config set fetch-retry-maxtimeout 600000 -g && pnpm install --frozen-lockfile
ENV PATH=/opt/app/node_modules/.bin:$PATH

COPY backend/ .
COPY LICENSE ./LICENSE
COPY scripts/image-inventory.cjs /tmp/image-inventory.cjs
RUN node /tmp/image-inventory.cjs /opt /usr/local/lib/node_modules && rm /tmp/image-inventory.cjs
# Strapi develop regenerates build output and types and can edit schemas and migrations.
RUN mkdir -p .strapi dist node_modules/.strapi .tmp public/uploads \
    && chown node:node .strapi dist node_modules/.strapi .tmp public/uploads \
    && chown -R node:node types src/api src/components src/extensions database/migrations
USER node
RUN ["pnpm", "run", "build"]
EXPOSE 1337
VOLUME [ "/opt/app/public/uploads", "/opt/app/.tmp" ]
CMD ["pnpm", "run", "develop"]
