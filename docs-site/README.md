# Waresens documentation site

Source of [docs.waresens.com](https://docs.waresens.com), built with [Astro Starlight](https://starlight.astro.build).

- Guides live in `../docs/` (also readable on GitHub). `scripts/sync-docs.mjs` copies them into
  `src/content/docs/guides/` before each build; do not edit that generated folder.
- Other pages (home, install, configuration reference) live in `src/content/docs/`.
- Colors follow waresens.com: `src/styles/waresens.css`.

```bash
npm ci
npm run dev      # http://localhost:4321
npm run build    # static site in dist/
```

Deploy: `docker build -f docs-site/Dockerfile -t waresens-docs .` from the repository root, or any static host
running `npm run build` in this folder.
