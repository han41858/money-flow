FROM eclipse-temurin:21-jre-jammy@sha256:a8bff88f760e87e0c8844f8461f807c203fd5e8f78c951c843024647e965eaf5 AS java
FROM node:24-bookworm@sha256:2eff7bfe375e165896a9398f15ec98647a1882909c9fb31fca16dd3e1dfe3624

ENV LANG=C.UTF-8 CI=true
ENV JAVA_HOME=/opt/java/openjdk
ENV FIREBASE_EMULATORS_PATH=/opt/firebase-emulators
ENV PLAYWRIGHT_BROWSERS_PATH=/opt/playwright
ENV PATH="/opt/java/openjdk/bin:$PATH"

COPY --from=java /opt/java/openjdk /opt/java/openjdk
WORKDIR /opt/money-flow
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY .github/scripts/verification.mjs /opt/money-flow/verification.mjs
RUN npm install --global "$(node -p 'require("./package.json").packageManager')" \
    "$(node --input-type=module -e 'import { firebaseCli } from "./verification.mjs"; console.log(firebaseCli)')" \
    --ignore-scripts \
    && firebase setup:emulators:firestore --non-interactive \
    && pnpm install --frozen-lockfile \
    && pnpm exec playwright install --with-deps chromium \
    && chmod -R a+rX /opt/firebase-emulators /opt/playwright /opt/money-flow

COPY .github/ai-validation/check /usr/local/bin/money-flow-check
