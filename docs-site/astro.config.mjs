// Waresens documentation (docs.waresens.com), built with Astro Starlight.
// Guides under ../docs are copied into src/content/docs/guides by scripts/sync-docs.mjs before each build.
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';

const REPO = 'https://github.com/haysec/Waresens';

export default defineConfig({
  site: 'https://docs.waresens.com',
  integrations: [
    starlight({
      title: 'Waresens Docs',
      description: 'Install, configure and run Waresens, the open-source cybersecurity awareness platform.',
      logo: { light: './src/assets/logo-light.png', dark: './src/assets/logo-dark.png', replacesTitle: true, alt: 'Waresens' },
      favicon: '/favicon.png',
      social: [{ icon: 'github', label: 'GitHub', href: REPO }],
      editLink: { baseUrl: `${REPO}/edit/main/docs-site/` },
      customCss: ['./src/styles/waresens.css'],
      // Dark code blocks in both themes, on the website's navy.
      expressiveCode: {
        themes: ['github-dark-default'],
        styleOverrides: { borderRadius: '10px', codeBackground: '#0A1630', frames: { editorTabBarBackground: '#0F1E3D', terminalTitlebarBackground: '#0F1E3D', terminalBackground: '#0A1630' } },
      },
      lastUpdated: false,
      pagination: true,
      sidebar: [
        {
          label: 'Get started',
          items: [
            { label: 'Introduction', slug: 'get-started/introduction' },
            { label: 'Installation overview', slug: 'get-started/install' },
            { label: 'Prerequisites', slug: 'get-started/prerequisites' },
            { label: 'Demo installation', slug: 'get-started/demo' },
            { label: 'Production installation', slug: 'get-started/production' },
            { label: 'Install from source', slug: 'get-started/from-source' },
            { label: 'Verify your installation', slug: 'get-started/verify' },
            { label: 'Troubleshooting', slug: 'get-started/troubleshooting' },
            { label: 'First steps', slug: 'get-started/first-steps' },
          ],
        },
        {
          label: 'Configuration',
          items: [
            { label: 'Environment variables', slug: 'configuration/environment' },
            { label: 'Deployment', slug: 'guides/deployment' },
            { label: 'SSO (Microsoft, Google)', slug: 'guides/sso' },
            { label: 'AI connection', slug: 'configuration/ai' },
          ],
        },
        {
          label: 'Features',
          items: [
            { label: 'Phishing simulations', slug: 'guides/phishing' },
            { label: 'Course authoring', slug: 'guides/course-authoring' },
            { label: 'Interactions', slug: 'guides/interactions' },
            { label: 'Languages', slug: 'guides/languages' },
          ],
        },
        {
          label: 'Development',
          items: [
            { label: 'Verification', slug: 'guides/verification' },
          ],
        },
      ],
    }),
  ],
});
