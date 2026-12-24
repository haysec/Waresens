# docs.waresens.com: builds the static site, then serves it with nginx.
# Build from the repository root so the guides in docs/ are included:
#   docker build -f docs-site/Dockerfile -t waresens-docs .
FROM node:22-alpine AS build
WORKDIR /repo
COPY docs ./docs
COPY docs-site/package.json docs-site/package-lock.json ./docs-site/
RUN cd docs-site && npm ci --no-audit --no-fund
COPY docs-site ./docs-site
RUN cd docs-site && npm run build

FROM nginx:1.27-alpine
COPY --from=build /repo/docs-site/dist /usr/share/nginx/html
EXPOSE 80
